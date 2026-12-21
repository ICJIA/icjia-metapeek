/**
 * @fileoverview The npm package (@icjia/metapeek-cli) against the repository.
 * In the repository the CLI runs the web app's modules in place; the package
 * is a bundle of them (packages/cli/build.mjs) plus a list of dependencies.
 * These tests keep that list honest and prove the bundle is the same CLI.
 */

import { describe, it, expect, beforeAll } from "vitest";
import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, mkdtempSync, readFileSync, symlinkSync } from "node:fs";
import { tmpdir } from "node:os";
import { join, resolve } from "node:path";

const REPO = resolve(__dirname, "../..");
const CLI = join(REPO, "packages/cli");
const pkg = JSON.parse(readFileSync(join(CLI, "package.json"), "utf-8"));
const root = JSON.parse(readFileSync(join(REPO, "package.json"), "utf-8"));

describe("npm package manifest", () => {
  it("is publishable and ships only the launcher, the bundle and its documents", () => {
    expect(pkg.private).toBeUndefined();
    expect(pkg.publishConfig).toEqual({ access: "public" });
    expect(pkg.bin).toEqual({ metapeek: "./metapeek" });
    expect(pkg.files).toEqual(["metapeek", "dist", "README.md", "CHANGELOG.md"]);
    expect(pkg.scripts.prepack).toBe("node build.mjs");
  });

  it("asks for the same dependency versions the web app is tested with", () => {
    for (const [name, range] of Object.entries(pkg.dependencies)) {
      // h3 reaches the web app through Nuxt, so the root has no range for it.
      if (name === "h3") {
        const installed = JSON.parse(
          readFileSync(join(REPO, "node_modules/h3/package.json"), "utf-8"),
        ).version;
        expect(`^${installed.split(".")[0]}.`, name).toBe((range as string).slice(0, 3));
        continue;
      }
      expect(range, name).toBe(root.dependencies[name]);
    }
  });
});

describe("the built package", () => {
  let packed: string;

  beforeAll(() => {
    execFileSync(process.execPath, ["build.mjs"], { cwd: CLI, stdio: "pipe" });
    // What npm installs: the files in "files", with no src/ beside them and
    // the dependencies in a node_modules above.
    packed = join(mkdtempSync(join(tmpdir(), "metapeek-pkg-")), "pkg");
    for (const file of ["metapeek", "dist", "package.json"]) {
      cpSync(join(CLI, file), join(packed, file), { recursive: true });
    }
    symlinkSync(join(REPO, "node_modules"), join(packed, "node_modules"));
  }, 60_000);

  const run = (dir: string, args: string[], input?: string) =>
    spawnSync(join(dir, "metapeek"), args, { input, encoding: "utf-8" });

  it("reports the package's version", () => {
    expect(run(packed, ["--version"]).stdout.trim()).toBe(`metapeek ${pkg.version}`);
  });

  it("gives the same JSON as the CLI run from the repository", () => {
    const html = readFileSync(join(CLI, "test/fixtures/jsonld-graph.html"), "utf-8");
    const args = ["--html-file", "-", "--json", "--no-ai-check"];
    const strip = (out: string) => {
      const data = JSON.parse(out);
      delete data.timing;
      delete data.analyzedAt;
      return data;
    };
    const built = run(packed, args, html);
    const source = run(CLI, args, html);
    expect(built.status).toBe(source.status);
    expect(strip(built.stdout)).toEqual(strip(source.stdout));
  });

  it("refuses a private address, as the repository CLI does", () => {
    const out = run(packed, ["http://127.0.0.1/"]);
    expect(out.status).not.toBe(0);
    expect(out.stderr).toContain("Internal addresses are not allowed");
  });

  it("says where --tests can be run instead of failing obscurely", () => {
    const out = run(packed, ["--tests"]);
    expect(out.status).toBe(2);
    expect(out.stderr).toContain("runs from a checkout");
  });
});
