/**
 * @fileoverview Tests for server/utils/fetcher.ts streaming behavior:
 * non-HTML responses must be rejected from their headers alone (no 5MB
 * download of a PDF just to 422 it), redirect bodies must be discarded
 * (only the Location header matters), and oversized Content-Length is
 * rejected before the body is read. undici and DNS validation are mocked;
 * the body objects record whether they were streamed or destroyed.
 */

import { describe, it, expect, vi, beforeEach } from "vitest";
import {
  fetchWithRedirects,
  fetchTextFollowingRedirects,
  fetchTextResult,
  probeImageUrl,
} from "../../server/utils/fetcher";
import { validateUrl } from "../../server/utils/proxy";

const { requestMock } = vi.hoisted(() => ({ requestMock: vi.fn() }));

// vi.mock calls are hoisted above the imports, so fetchWithRedirects
// receives these fakes despite the import appearing first.
vi.mock("undici", () => ({
  request: requestMock,
  Agent: class {
    async close() {}
  },
}));

vi.mock("../../server/utils/proxy", async (importOriginal) => {
  const actual = await importOriginal<
    typeof import("../../server/utils/proxy")
  >();
  return {
    ...actual,
    validateUrl: vi.fn(async () => ({
      ok: true,
      resolvedAddresses: { ipv4: ["93.184.216.34"], ipv6: [] },
    })),
  };
});

const ADDRESSES = { ipv4: ["93.184.216.34"], ipv6: [] };

/**
 * A fake undici body that records how it was disposed of.
 *
 * `destroy()` here throws the way undici's real BodyReadable behaves: it emits
 * an AbortError (UND_ERR_ABORTED) asynchronously, which surfaces as an
 * *uncaught exception* rather than a rejected promise — no surrounding
 * try/catch can intercept it, and on Lambda it kills the whole function.
 * Production hit exactly this. Discarding must go through `dump()`.
 */
function makeBody(chunks: string[]) {
  const state = { read: false, destroyed: false, dumped: false };
  const body = {
    destroy() {
      state.destroyed = true;
      const err = new Error("Request aborted") as Error & { code?: string };
      err.code = "UND_ERR_ABORTED";
      // Mirrors undici: the error escapes the caller's control flow.
      setImmediate(() => {
        throw err;
      });
    },
    async dump() {
      state.dumped = true;
    },
    async *[Symbol.asyncIterator]() {
      for (const chunk of chunks) {
        state.read = true;
        yield Buffer.from(chunk);
      }
    },
  };
  return { body, state };
}

beforeEach(() => {
  requestMock.mockReset();
});

describe("fetchWithRedirects streaming discipline", () => {
  it("rejects non-HTML content types from headers alone, without reading the body", async () => {
    const { body, state } = makeBody(["%PDF-1.7 pretend this is 5MB"]);
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "application/pdf" },
      body,
    });

    await expect(
      fetchWithRedirects("https://example.com/report.pdf", ADDRESSES),
    ).rejects.toMatchObject({
      statusCode: 422,
      message: expect.stringContaining("application/pdf"),
    });
    expect(state.read).toBe(false);
    expect(state.dumped).toBe(true);
    expect(state.destroyed).toBe(false);
  });

  it("discards redirect bodies and follows Location to the final HTML", async () => {
    const hop = makeBody(["<html>301 Moved</html>"]);
    const final = makeBody(["<html><head><title>ok</title></head></html>"]);
    requestMock
      .mockResolvedValueOnce({
        statusCode: 301,
        headers: {
          location: "https://example.com/next",
          "content-type": "text/html",
        },
        body: hop.body,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        headers: { "content-type": "text/html; charset=utf-8" },
        body: final.body,
      });

    const result = await fetchWithRedirects("https://example.com/", ADDRESSES);

    expect(result.html).toBe("<html><head><title>ok</title></head></html>");
    expect(result.finalUrl).toBe("https://example.com/next");
    expect(result.redirectChain).toHaveLength(1);
    expect(hop.state.read).toBe(false);
    expect(hop.state.dumped).toBe(true);
    expect(hop.state.destroyed).toBe(false);
    expect(final.state.read).toBe(true);
  });

  it("rejects oversized Content-Length before reading the body", async () => {
    const { body, state } = makeBody(["x"]);
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: {
        "content-type": "text/html",
        "content-length": "99999999",
      },
      body,
    });

    await expect(
      fetchWithRedirects("https://example.com/huge", ADDRESSES),
    ).rejects.toMatchObject({ statusCode: 413 });
    expect(state.read).toBe(false);
    expect(state.dumped).toBe(true);
    expect(state.destroyed).toBe(false);
  });

  it("never calls destroy() on a body — it crashes the process on Lambda", async () => {
    // Regression guard for the production 502s: undici's destroy() emits an
    // async AbortError that no try/catch can reach.
    const oversized = makeBody(["x".repeat(32)]);
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "text/html", "content-length": "99999999" },
      body: oversized.body,
    });
    await expect(
      fetchWithRedirects("https://example.com/huge", ADDRESSES),
    ).rejects.toMatchObject({ statusCode: 413 });

    const redirect = makeBody(["<html>moved</html>"]);
    const final = makeBody(["<html><head><title>t</title></head></html>"]);
    requestMock
      .mockResolvedValueOnce({
        statusCode: 302,
        headers: { location: "https://example.com/x", "content-type": "text/html" },
        body: redirect.body,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        headers: { "content-type": "text/html" },
        body: final.body,
      });
    await fetchWithRedirects("https://example.com/", ADDRESSES);

    for (const s of [oversized.state, redirect.state, final.state]) {
      expect(s.destroyed).toBe(false);
    }
  });
});

describe("fetchWithRedirects overall deadline", () => {
  it("passes one abort signal to every hop so the chain shares a wall-clock budget", async () => {
    requestMock
      .mockResolvedValueOnce({
        statusCode: 301,
        headers: { location: "https://www.example.com/" },
        body: makeBody([]).body,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        headers: { "content-type": "text/html" },
        body: makeBody(["<html><head></head></html>"]).body,
      });

    await fetchWithRedirects("https://example.com/", ADDRESSES);

    const first = requestMock.mock.calls[0]![1].signal;
    const second = requestMock.mock.calls[1]![1].signal;
    expect(first).toBeInstanceOf(AbortSignal);
    expect(second).toBe(first);
  });

  it("maps an expired deadline to a 504, not a generic 502", async () => {
    requestMock.mockRejectedValueOnce(
      Object.assign(new Error("The operation was aborted due to timeout"), {
        name: "TimeoutError",
      }),
    );
    await expect(
      fetchWithRedirects("https://example.com/", ADDRESSES),
    ).rejects.toMatchObject({ statusCode: 504 });
  });
});

describe("fetchTextFollowingRedirects", () => {
  const OPTS = { timeoutMs: 5000, maxBytes: 102_400 };

  it("follows an apex → www redirect to the real robots.txt", async () => {
    requestMock
      .mockResolvedValueOnce({
        statusCode: 301,
        headers: { location: "https://www.example.com/robots.txt" },
        body: makeBody(["moved"]).body,
      })
      .mockResolvedValueOnce({
        statusCode: 200,
        headers: { "content-type": "text/plain" },
        body: makeBody(["User-agent: *\nAllow: /"]).body,
      });

    const text = await fetchTextFollowingRedirects(
      "https://example.com/robots.txt",
      ADDRESSES,
      OPTS,
    );

    expect(text).toBe("User-agent: *\nAllow: /");
    expect(requestMock.mock.calls[1]![0]).toBe(
      "https://www.example.com/robots.txt",
    );
  });

  it("re-validates every hop and gives up when one is blocked", async () => {
    requestMock.mockResolvedValueOnce({
      statusCode: 302,
      headers: { location: "https://www.example.com/robots.txt" },
      body: makeBody([]).body,
    });
    vi.mocked(validateUrl).mockResolvedValueOnce({
      ok: false,
      reason: "Internal addresses are not allowed",
    });

    const text = await fetchTextFollowingRedirects(
      "https://example.com/robots.txt",
      ADDRESSES,
      OPTS,
    );

    expect(text).toBeNull();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("refuses to follow a redirect to a different site", async () => {
    requestMock.mockResolvedValueOnce({
      statusCode: 302,
      headers: { location: "https://other.example.net/secret.txt" },
      body: makeBody([]).body,
    });
    const text = await fetchTextFollowingRedirects(
      "https://example.com/robots.txt",
      ADDRESSES,
      OPTS,
    );
    expect(text).toBeNull();
    expect(requestMock).toHaveBeenCalledTimes(1);
  });

  it("rejects a non-text response from its headers, without reading the body", async () => {
    const { body, state } = makeBody(["%PDF-1.7"]);
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "application/pdf" },
      body,
    });
    expect(
      await fetchTextFollowingRedirects(
        "https://example.com/robots.txt",
        ADDRESSES,
        OPTS,
      ),
    ).toBeNull();
    expect(state.read).toBe(false);
  });

  it("returns null for a 404 and for a redirect loop", async () => {
    requestMock.mockResolvedValueOnce({
      statusCode: 404,
      headers: {},
      body: makeBody(["nope"]).body,
    });
    expect(
      await fetchTextFollowingRedirects(
        "https://example.com/llms.txt",
        ADDRESSES,
        OPTS,
      ),
    ).toBeNull();

    requestMock.mockReset();
    requestMock.mockImplementation(async () => ({
      statusCode: 302,
      headers: { location: "https://example.com/robots.txt" },
      body: makeBody([]).body,
    }));
    expect(
      await fetchTextFollowingRedirects(
        "https://example.com/robots.txt",
        ADDRESSES,
        OPTS,
      ),
    ).toBeNull();
    expect(requestMock).toHaveBeenCalledTimes(4); // 1 + maxRedirects (3)
  });

  it("returns null instead of throwing on a network error", async () => {
    requestMock.mockRejectedValueOnce(new Error("ECONNRESET"));
    expect(
      await fetchTextFollowingRedirects(
        "https://example.com/robots.txt",
        ADDRESSES,
        OPTS,
      ),
    ).toBeNull();
  });
});

describe("fetchTextResult (sitemaps)", () => {
  const OPTS = { timeoutMs: 5000, maxBytes: 1000, allowXml: true };

  it("accepts application/xml only when allowXml is set", async () => {
    const xml = "<urlset><url><loc>https://example.com/</loc></url></urlset>";
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "application/xml; charset=utf-8" },
      body: makeBody([xml]).body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, OPTS),
    ).toEqual({ status: "ok", text: xml, finalUrl: "https://example.com/sitemap.xml" });

    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "application/xml" },
      body: makeBody([xml]).body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, {
        timeoutMs: 5000,
        maxBytes: 1000,
      }),
    ).toEqual({ status: "missing" });
  });

  it("still refuses non-text, non-XML types with allowXml", async () => {
    const { body, state } = makeBody(["\x1f\x8b"]);
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "application/gzip" },
      body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, OPTS),
    ).toEqual({ status: "missing" });
    expect(state.read).toBe(false);
  });

  it("distinguishes a file that is too large from one that is missing", async () => {
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "text/xml", "content-length": "5000000" },
      body: makeBody(["x"]).body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, OPTS),
    ).toEqual({ status: "too-large" });

    // No Content-Length: the limit is enforced while streaming.
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "text/xml" },
      body: makeBody(["a".repeat(600), "b".repeat(600)]).body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, OPTS),
    ).toEqual({ status: "too-large" });

    requestMock.mockResolvedValueOnce({
      statusCode: 404,
      headers: {},
      body: makeBody([]).body,
    });
    expect(
      await fetchTextResult("https://example.com/sitemap.xml", ADDRESSES, OPTS),
    ).toEqual({ status: "missing" });
  });
});

describe("fetchWithRedirects — X-Robots-Tag", () => {
  it("returns the header of the final response, and null when absent", async () => {
    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "text/html", "x-robots-tag": "noindex, nofollow" },
      body: makeBody(["<html></html>"]).body,
    });
    expect(
      (await fetchWithRedirects("https://example.com/", ADDRESSES)).xRobotsTag,
    ).toBe("noindex, nofollow");

    requestMock.mockResolvedValueOnce({
      statusCode: 200,
      headers: { "content-type": "text/html" },
      body: makeBody(["<html></html>"]).body,
    });
    expect(
      (await fetchWithRedirects("https://example.com/", ADDRESSES)).xRobotsTag,
    ).toBeNull();
  });
});

describe("probeImageUrl", () => {
  const head = (statusCode: number, contentType?: string) => ({
    statusCode,
    headers: contentType ? { "content-type": contentType } : {},
    body: makeBody([]).body,
  });

  it("validates with http:// allowed — an http og:image is a working og:image", async () => {
    // Before 0.21.0 the probe reused the HTTPS-only rule, so in production
    // an http:// image was never requested, reported "not reachable", and
    // that verdict capped the page's grade at F.
    requestMock.mockResolvedValueOnce(head(200, "image/png"));
    const result = await probeImageUrl("http://example.com/card.png");

    expect(vi.mocked(validateUrl)).toHaveBeenLastCalledWith(
      "http://example.com/card.png",
      { allowHttp: true },
    );
    expect(result).toEqual({ reachable: true, contentType: "image/png" });
  });

  it("reports unknown, not unreachable, when only the port is refused", async () => {
    vi.mocked(validateUrl).mockResolvedValueOnce({
      ok: false,
      code: "port",
      reason: "Port 9000 is not allowed.",
    });
    expect(await probeImageUrl("https://example.com:9000/card.png")).toEqual({});
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("reports unreachable for a private or unresolvable address", async () => {
    vi.mocked(validateUrl).mockResolvedValueOnce({
      ok: false,
      reason: "URL resolves to a private or reserved address.",
    });
    // The reason travels with the verdict so the caller can log the refusal.
    expect(await probeImageUrl("https://intranet.example/card.png")).toEqual({
      reachable: false,
      blockedReason: "URL resolves to a private or reserved address.",
    });
    expect(requestMock).not.toHaveBeenCalled();
  });

  it("reports unreachable on a 4xx and falls back to GET when HEAD is refused", async () => {
    requestMock.mockResolvedValueOnce(head(404));
    expect((await probeImageUrl("https://example.com/missing.png")).reachable).toBe(false);

    requestMock.mockResolvedValueOnce(head(405)).mockResolvedValueOnce(head(206, "image/jpeg"));
    expect(await probeImageUrl("https://example.com/card.jpg")).toEqual({
      reachable: true,
      contentType: "image/jpeg",
    });
    expect(requestMock.mock.calls.at(-1)![1].method).toBe("GET");
  });

  it("returns unknown when the probe itself fails", async () => {
    requestMock.mockRejectedValueOnce(new Error("socket hang up"));
    expect(await probeImageUrl("https://example.com/card.png")).toEqual({});
  });
});
