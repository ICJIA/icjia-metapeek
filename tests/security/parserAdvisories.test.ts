import { describe, expect, it } from "vitest";
import { parseMetaTags } from "../../shared/parser";

// The published attacks on parse5 and domutils, both of which MetaPeek used
// through cheerio until 0.30.0. The faults took seconds to minutes, or ended
// the process; a page of the same shape must take a moment, and the tags in
// it must still be found.
const PATIENCE = process.env.CI ? 3 : 1;
const TAGS = '<title>T</title><meta name="description" content="D">';

const ATTACKS: Record<string, string> = {
  "two low surrogates in a row (GHSA-wp8c-jm64-5g84)": `${TAGS}\uDC00\uDC00<h1>\uDC00\uDC00</h1>`,
  "5,000 elements inside 5,000 nested ones (GHSA-42h4-gpjh-8xhf)": "<div>".repeat(5000) + TAGS + "<i></i>".repeat(5000),
  "40,000 siblings (GHSA-42h4-gpjh-8xhf)": TAGS + "<br>".repeat(40_000),
  "8,000 nested feed items with media (GHSA-67qx-9g9r-35qr)": `<rss><channel>${TAGS}${"<item>".repeat(8000)}${'<media:content url="x"/>'.repeat(8000)}`,
  "40,000 nested elements (GHSA-qx47-vpjg-465w)": "<div>".repeat(40_000) + TAGS,
  "text under 100,000 nested elements (GHSA-f3vc-4w2g-4762)": `${TAGS}<h1>${"<b>".repeat(100_000)}x`,
  "a tag under 100,000 nested elements (GHSA-5pwf-qwq7-cwxj)": "<span>".repeat(100_000) + TAGS,
  "matches at every depth (GHSA-pvqx-4ghw-x6gp)": '<div><link rel="alternate" hreflang="en" href="/a">'.repeat(10_000) + TAGS,
  "nested <svg> and <math>": "<svg><math>".repeat(20_000) + TAGS,
};

describe("published attacks on HTML parsing libraries", { timeout: 60_000 }, () => {
  for (const [name, html] of Object.entries(ATTACKS)) {
    it(name, () => {
      const started = performance.now();
      const { title, description } = parseMetaTags(html);
      expect(performance.now() - started).toBeLessThan(2000 * PATIENCE);
      expect({ title, description }).toEqual({ title: "T", description: "D" });
    });
  }
});
