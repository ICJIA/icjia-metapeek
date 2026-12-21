/**
 * @fileoverview The guides: that the registry is whole, that every check a
 * guide is linked from exists, and that the numbers the guides quote are the
 * numbers the analyzer uses.
 */

import { describe, it, expect } from "vitest";
import {
  GUIDE_FOR_CHECK,
  GUIDE_GROUPS,
  guidePath,
  guideSlugFor,
  parseInline,
  type GuideBlock,
} from "#shared/guides";
import { GUIDES, getGuide } from "#shared/guide-content";
import { parseMetaTags } from "#shared/parser";
import { generateDiagnostics } from "#shared/diagnostics";
import { assessAiReadiness, AI_BOTS } from "#shared/ai-readiness";
import { assessSeoInsights } from "#shared/seo-insights";
import { LIMITS, IMAGE_SPECS } from "#shared/constants";

const slugs = GUIDES.map((guide) => guide.slug);

/** Every string a guide shows, for searching. */
function textOf(blocks: GuideBlock[]): string {
  return blocks
    .map((block) => {
      switch (block.kind) {
        case "h2":
        case "p":
        case "note":
          return block.text;
        case "list":
        case "steps":
          return block.items.join("\n");
        case "code":
          return `${block.label}\n${block.code}`;
        case "table":
          return [block.head, ...block.rows].map((row) => row.join(" | ")).join("\n");
      }
    })
    .join("\n");
}

describe("guide registry", () => {
  it("has unique, URL-safe slugs and a known group for each guide", () => {
    expect(new Set(slugs).size).toBe(slugs.length);
    const groups = GUIDE_GROUPS.map((group) => group.id);
    for (const guide of GUIDES) {
      expect(guide.slug).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      expect(groups).toContain(guide.group);
      expect(guide.updated).toMatch(/^\d{4}-\d{2}-\d{2}$/);
      expect(getGuide(guide.slug)).toBe(guide);
    }
    for (const group of groups) {
      expect(GUIDES.some((guide) => guide.group === group), group).toBe(true);
    }
  });

  it("gives each guide a title and a summary that fit a search result", () => {
    for (const guide of GUIDES) {
      // "<title> | MetaPeek" is what the page's <title> becomes.
      expect(guide.title.length, guide.slug).toBeLessThanOrEqual(70);
      expect(guide.summary.length, guide.slug).toBeGreaterThanOrEqual(80);
      // Under the analyzer's own limit, with room: search results cut by width.
      expect(guide.summary.length, guide.slug).toBeLessThanOrEqual(LIMITS.DESCRIPTION_GOOGLE - 10);
      expect(guide.explains.length, guide.slug).toBeGreaterThan(0);
      expect(guide.blocks[0]?.kind, guide.slug).toBe("p");
    }
  });

  it("links only to guides that exist, never to itself", () => {
    for (const guide of GUIDES) {
      expect(guide.related.length, guide.slug).toBeGreaterThan(0);
      for (const other of guide.related) {
        expect(slugs, `${guide.slug} → ${other}`).toContain(other);
        expect(other).not.toBe(guide.slug);
      }
    }
  });

  it("has unique section ids within a guide, and consistent table rows", () => {
    for (const guide of GUIDES) {
      const ids = guide.blocks.flatMap((block) => (block.kind === "h2" ? [block.id] : []));
      expect(new Set(ids).size, guide.slug).toBe(ids.length);
      for (const id of ids) expect(id).toMatch(/^[a-z0-9]+(-[a-z0-9]+)*$/);
      for (const block of guide.blocks) {
        if (block.kind !== "table") continue;
        for (const row of block.rows) expect(row.length, guide.slug).toBe(block.head.length);
      }
    }
  });

  it("uses only links that resolve: https, or a page of this site", () => {
    for (const guide of GUIDES) {
      const marks = textOf(guide.blocks).match(/\[[^\]]+\]\([^)\s]+\)/g) ?? [];
      for (const mark of marks) {
        const [segment] = parseInline(mark);
        expect(segment?.kind, `${guide.slug}: ${mark}`).toBe("link");
        if (segment?.kind !== "link" || segment.external) continue;
        const known = segment.href === "/" || slugs.some((slug) => guidePath(slug) === segment.href);
        expect(known, `${guide.slug}: ${segment.href}`).toBe(true);
      }
    }
  });
});

describe("parseInline", () => {
  it("splits text, code and links", () => {
    expect(parseInline("Use `og:title`, see [the spec](https://ogp.me) or [home](/).")).toEqual([
      { kind: "text", text: "Use " },
      { kind: "code", text: "og:title" },
      { kind: "text", text: ", see " },
      { kind: "link", text: "the spec", href: "https://ogp.me", external: true },
      { kind: "text", text: " or " },
      { kind: "link", text: "home", href: "/", external: false },
      { kind: "text", text: "." },
    ]);
  });

  it("leaves any other link target as plain text", () => {
    for (const href of ["javascript:alert(1)", "http://example.com", "//evil.example", "data:text/html,x"]) {
      const segments = parseInline(`[x](${href})`);
      expect(segments.every((segment) => segment.kind === "text"), href).toBe(true);
    }
  });

  it("does not treat markup inside code as a link", () => {
    expect(parseInline("`[a](https://b.example)`")).toEqual([{ kind: "code", text: "[a](https://b.example)" }]);
  });
});

describe("checks and their guides", () => {
  const tags = parseMetaTags("<html><head><title>t</title></head><body></body></html>");

  it("maps only to guides that exist", () => {
    for (const map of Object.values(GUIDE_FOR_CHECK)) {
      for (const slug of Object.values(map)) expect(slugs).toContain(slug);
    }
    expect(guideSlugFor("ai", "llms-txt")).toBe("llms-txt");
    expect(guideSlugFor("ai", "no-such-check")).toBeNull();
    expect(guideSlugFor("ai", "constructor")).toBeNull();
  });

  it("maps only checks the analyzer really has", () => {
    const diagnostics = Object.keys(generateDiagnostics(tags));
    for (const key of Object.keys(GUIDE_FOR_CHECK.diagnostics)) expect(diagnostics).toContain(key);

    const ai = assessAiReadiness(tags, { robotsTxt: null, llmsTxt: null }).checks.map((c) => c.id);
    for (const id of Object.keys(GUIDE_FOR_CHECK.ai)) expect(ai, id).toContain(id);

    const insights = assessSeoInsights(tags, {
      urlMode: true,
      pageUrl: "https://example.com/",
      renderDiff: [],
    });
    const seo = insights.checks.map((c) => c.id);
    for (const id of Object.keys(GUIDE_FOR_CHECK.seo)) expect(seo, id).toContain(id);

    const signals = insights.indexability?.signals.map((s) => s.id) ?? [];
    for (const id of Object.keys(GUIDE_FOR_CHECK.indexability)) expect(signals, id).toContain(id);
  });

  it("covers every AI readiness check except language", () => {
    const ai = assessAiReadiness(tags, { robotsTxt: null, llmsTxt: null }).checks.map((c) => c.id);
    const unmapped = ai.filter((id) => guideSlugFor("ai", id) === null);
    expect(unmapped).toEqual(["language"]);
  });
});

describe("the guides quote the analyzer's own numbers", () => {
  const text = (slug: string) => textOf(getGuide(slug)!.blocks);

  it("title and description lengths", () => {
    const t = text("title-and-description");
    expect(t).toContain(`Over ${LIMITS.TITLE_GOOGLE} characters`);
    expect(t).toContain(`Over ${LIMITS.DESCRIPTION_GOOGLE} characters`);
    const short = parseMetaTags(`<title>t</title><meta name="description" content="${"a".repeat(49)}">`);
    expect(generateDiagnostics(short).description.status).toBe("yellow");
    expect(t).toContain("Under 50 characters");
    // AI readiness: 80 passes, 50–79 warns, below 50 fails.
    const quality = (n: number) =>
      assessAiReadiness(parseMetaTags(`<title>t</title><meta name="description" content="${"a".repeat(n)}">`), {})
        .checks.find((c) => c.id === "description-quality")!.status;
    expect([quality(80), quality(79), quality(50), quality(49)]).toEqual(["pass", "warn", "warn", "fail"]);
    expect(t).toContain("80 characters or more, warns between 50 and 79, and fails below 50");
  });

  it("image sizes", () => {
    const t = text("og-image");
    const { FACEBOOK, TWITTER_LARGE, LINKEDIN } = IMAGE_SPECS;
    expect(t).toContain(`${FACEBOOK.recommended.width}×${FACEBOOK.recommended.height}`);
    expect(t).toContain(`${FACEBOOK.min.width}×${FACEBOOK.min.height} for Facebook and LinkedIn`);
    expect(LINKEDIN.min).toEqual(FACEBOOK.min);
    expect(t).toContain(`${TWITTER_LARGE.min.width}×${TWITTER_LARGE.min.height} for X's large card`);
  });

  it("the AI crawlers, all of them", () => {
    const t = text("ai-crawlers");
    for (const bot of AI_BOTS) expect(t, bot).toContain(`\`${bot}\``);
    expect(t).toContain("all eight blocked");
    expect(AI_BOTS).toHaveLength(8);
  });

  it("the llms.txt template passes the check it describes", () => {
    const template = getGuide("llms-txt")!.blocks.find(
      (block) => block.kind === "code" && block.label === "/llms.txt",
    );
    expect(template?.kind).toBe("code");
    const check = assessAiReadiness(parseMetaTags("<title>t</title>"), {
      robotsTxt: null,
      llmsTxt: template?.kind === "code" ? template.code : "",
    }).checks.find((c) => c.id === "llms-txt");
    expect(check?.status).toBe("pass");
  });

  it("the ARD example passes once its placeholder is filled in, and the robots.txt examples do what they say", () => {
    const blocks = getGuide("ard-manifest")!.blocks;
    const example = blocks.find((block) => block.kind === "code");
    const manifest = example?.kind === "code" ? example.code : "";
    const ard = assessAiReadiness(parseMetaTags("<title>t</title>"), { robotsTxt: null, llmsTxt: null, ardJson: manifest })
      .checks.find((c) => c.id === "ard-manifest");
    expect(ard?.status).toBe("pass");
    expect(ard?.message).toBe("ARD manifest found with 1 entry.");

    const robots = getGuide("ai-crawlers")!.blocks.flatMap((block) => (block.kind === "code" ? [block] : []));
    const statusOf = (robotsTxt: string) =>
      assessAiReadiness(parseMetaTags("<title>t</title>"), { robotsTxt, llmsTxt: null })
        .checks.find((c) => c.id === "robots-txt")!;
    expect(statusOf(robots[0]!.code).status).toBe("fail");
    const partial = statusOf(robots[1]!.code);
    expect(partial.status).toBe("warn");
    expect(partial.message).toContain("2 of 8");
  });

  it("the structured-data example satisfies the three checks it names", () => {
    const example = getGuide("structured-data")!.blocks.find((block) => block.kind === "code");
    const html = `<html><head><title>t</title>${example?.kind === "code" ? example.code : ""}</head></html>`;
    const checks = assessAiReadiness(parseMetaTags(html), {}).checks;
    for (const id of ["json-ld", "authorship", "freshness"]) {
      expect(checks.find((c) => c.id === id)?.status, id).toBe("pass");
    }
  });
});
