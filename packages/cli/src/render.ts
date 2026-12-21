/**
 * @fileoverview JavaScript rendering for the CLI (`--render`). Runs the web
 * app's own renderer — netlify/functions/fetch-spa.mjs, unchanged — against a
 * headless Chromium on this machine, so the page is loaded under exactly the
 * rules the hosted app applies: HTTPS only, every host the page contacts
 * validated and pinned by the loopback egress proxy, no WebRTC, no popups.
 *
 * @module cli/render
 */

import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { isAbsolute, join } from "node:path";
import { randomBytes } from "node:crypto";
import { CliError } from "./errors";

export interface RenderedPage {
  finalUrl: string;
  head: string;
  bodySnippet: string;
  timing: number;
}

/** Finds a chrome-headless-shell binary: the env override, then Playwright's cache. */
export function findHeadlessShell(env: NodeJS.ProcessEnv = process.env): string | null {
  // Both variables name something that will be executed. A relative value
  // (Playwright's own PLAYWRIGHT_BROWSERS_PATH=0 is one) resolves against
  // the current directory, so running `metapeek --render` inside a cloned
  // repository could launch a "browser" that repository planted. Only an
  // absolute path is honoured.
  const override = env.CHROMIUM_EXECUTABLE_PATH;
  if (override) return isAbsolute(override) && existsSync(override) ? override : null;

  const browsersPath = env.PLAYWRIGHT_BROWSERS_PATH;
  const roots = [
    browsersPath && isAbsolute(browsersPath) ? browsersPath : undefined,
    join(homedir(), "Library", "Caches", "ms-playwright"),
    join(homedir(), ".cache", "ms-playwright"),
    env.LOCALAPPDATA ? join(env.LOCALAPPDATA, "ms-playwright") : undefined,
  ].filter((p): p is string => !!p && existsSync(p));

  for (const root of roots) {
    const builds = readdirSync(root)
      .filter((name) => /^chromium_headless_shell-\d+$/.test(name))
      .sort((a, b) => Number(b.split("-")[1]) - Number(a.split("-")[1]));
    for (const build of builds) {
      for (const platformDir of readdirSync(join(root, build))) {
        for (const binary of ["chrome-headless-shell", "headless_shell", "chrome-headless-shell.exe"]) {
          const candidate = join(root, build, platformDir, binary);
          if (existsSync(candidate)) return candidate;
        }
      }
    }
  }
  return null;
}

/**
 * Renders a page with JavaScript and returns its `<head>`, as the web app's
 * "Render with JavaScript" button does.
 *
 * @throws CliError with the renderer's own message when it refuses or fails
 */
export async function renderWithJs(url: string): Promise<RenderedPage> {
  const executable = findHeadlessShell();
  if (!executable) {
    throw new CliError(
      "--render needs a headless Chromium. Install one with `npx playwright install chromium` " +
        "(`pnpm exec playwright install chromium` in the MetaPeek repository), or set " +
        "CHROMIUM_EXECUTABLE_PATH to a chrome-headless-shell binary.",
    );
  }
  process.env.CHROMIUM_EXECUTABLE_PATH = executable;

  // The renderer reports failures to the hosted error log when it finds
  // Supabase credentials. A local run must never write there.
  delete process.env.SUPABASE_URL;
  delete process.env.SUPABASE_PUBLISHABLE_KEY;
  delete process.env.SUPABASE_SECRET_KEY;

  // The function rate-limits anonymous callers (it is a public endpoint when
  // hosted). A one-off key for this process takes its authenticated lane.
  const key = process.env.METAPEEK_API_KEY || randomBytes(24).toString("hex");
  process.env.METAPEEK_API_KEY = key;

  // Imported only when --render is used: it loads puppeteer.
  const { default: handler } = (await import("../../../netlify/functions/fetch-spa.mjs")) as {
    default: (req: Request) => Promise<Response>;
  };

  // The function logs failures as JSON lines for Netlify's log drain; the CLI
  // reports the failure itself, once, in plain words.
  const consoleError = console.error;
  console.error = () => {};
  let data: {
    ok?: boolean;
    error?: string;
    finalUrl?: string;
    head?: string;
    bodySnippet?: string;
    timing?: number;
  };
  try {
    const response = await handler(
      new Request("http://localhost/api/fetch-spa", {
        method: "POST",
        headers: { "Content-Type": "application/json", Authorization: `Bearer ${key}` },
        body: JSON.stringify({ url }),
      }),
    );
    data = (await response.json()) as typeof data;
  } finally {
    console.error = consoleError;
  }

  if (!data.ok || !data.head) {
    throw new CliError(`JavaScript render failed: ${data.error || "SPA render failed"}`);
  }
  return {
    finalUrl: data.finalUrl || url,
    head: data.head,
    bodySnippet: data.bodySnippet ?? "",
    timing: data.timing ?? 0,
  };
}
