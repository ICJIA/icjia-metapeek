import { describe, it, expect } from "vitest";
import { parseMetaTags } from "../../shared/parser";

const names = (html: string) =>
  parseMetaTags(html).seoInsights.detectedAnalytics.map((a) => a.name);

const page = (body: string) =>
  `<!doctype html><html><head><title>t</title></head><body>${body}</body></html>`;

describe("Plausible detection", () => {
  it("detects the standard plausible.io script tag", () => {
    expect(
      names(page('<script defer data-domain="example.com" src="https://plausible.io/js/script.js"></script>')),
    ).toContain("Plausible Analytics");
  });

  // metaincognita.com: @nuxtjs/plausible bundles the tracker into the app's own
  // JavaScript, so the only trace in the HTML is the Nuxt runtime config.
  it("detects Plausible bundled by the Nuxt module (runtime config only)", () => {
    const html = page(
      '<script type="module" src="/_nuxt/B7DsnQVo.js"></script>' +
        '<script>window.__NUXT__={};window.__NUXT__.config={public:{plausible:{enabled:true,hashMode:false,domain:"",apiHost:"https://plausible.io",proxy:false}},app:{baseURL:"/"}}</script>',
    );
    const found = parseMetaTags(html).seoInsights.detectedAnalytics.find(
      (a) => a.name === "Plausible Analytics",
    );
    expect(found).toBeDefined();
    expect(found!.evidence).toMatch(/bundled/i);
  });

  it("does not report a Nuxt Plausible module that is switched off", () => {
    const html = page(
      '<script>window.__NUXT__={};window.__NUXT__.config={public:{plausible:{enabled:false,apiHost:"https://plausible.io"}}}</script>',
    );
    expect(names(html)).not.toContain("Plausible Analytics");
  });

  it("detects the inline window.plausible queue stub", () => {
    const html = page(
      '<script defer data-domain="example.com" src="/js/script.js"></script>' +
        "<script>window.plausible = window.plausible || function() { (window.plausible.q = window.plausible.q || []).push(arguments) }</script>",
    );
    expect(names(html)).toContain("Plausible Analytics");
  });

  it("detects self-hosted Plausible served from another host", () => {
    const html = page(
      '<script defer data-domain="metapeek.icjia.app" src="https://plausible.icjia.cloud/js/script.js"></script>',
    );
    const found = parseMetaTags(html).seoInsights.detectedAnalytics.find(
      (a) => a.name === "Plausible Analytics",
    );
    expect(found?.evidence).toContain("plausible.icjia.cloud/js/script.js");
  });

  it("detects a Plausible script with extensions, proxied through the site", () => {
    expect(
      names(page('<script defer data-domain="example.com" src="/js/script.outbound-links.tagged-events.js"></script>')),
    ).toContain("Plausible Analytics");
  });

  it("does not take an unrelated script with data-domain for Plausible", () => {
    expect(
      names(page('<script data-domain="example.com" src="/assets/widget.js"></script>')),
    ).toEqual([]);
  });

  it("does not report Plausible for a page that only mentions the word in text", () => {
    expect(names(page("<p>We compared Plausible and Fathom.</p>"))).toEqual([]);
  });
});
