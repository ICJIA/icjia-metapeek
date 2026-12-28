// Builds the npm package's copy of the CLI: dist/main.mjs.
//
// In this repository the CLI runs its TypeScript, and the web app's, in place
// (see ./metapeek). A package installed from npm has no repository around it,
// so `npm pack` / `npm publish` run this first (the "prepack" script) and ship
// the result. Nothing here is committed: dist/ is rebuilt from the same
// sources every time, so there is still one copy of the analysis.
//
// Bundled in: src/, ../../shared, ../../server/utils, ../../app/utils,
// ../../metapeek.config.ts, the renderer (../../netlify/functions) and the
// HTML parser: htmlparser2 and css-select, with the packages they are built on.
// Left as imports: every package in "dependencies".
//
// Why the parser is bundled: the package then carries the exact versions the
// tests ran. parser.ts builds on htmlparser2's internals to bound how deep a
// page can go, so another version, resolved at install time, could lose that
// limit without a sign.

import { build } from "esbuild";
import { existsSync, readFileSync, readdirSync, rmSync, writeFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const here = path.dirname(fileURLToPath(import.meta.url));
const repo = path.resolve(here, "..", "..");
const pkg = JSON.parse(readFileSync(path.join(here, "package.json"), "utf-8"));

rmSync(path.join(here, "dist"), { recursive: true, force: true });

const result = await build({
  absWorkingDir: here,
  entryPoints: { main: "src/main.ts" },
  outdir: "dist",
  outExtension: { ".js": ".mjs" },
  bundle: true,
  // --render imports the renderer only when asked to; splitting keeps
  // puppeteer out of every other run.
  splitting: true,
  chunkNames: "[name]-[hash]",
  format: "esm",
  platform: "node",
  target: "node22.18",
  alias: { "#shared": path.join(repo, "shared") },
  external: Object.keys(pkg.dependencies),
  // The bundled CommonJS packages call require() for Node's built-ins.
  banner: {
    js: 'import { createRequire as __metapeekRequire } from "node:module";\nconst require = __metapeekRequire(import.meta.url);',
  },
  legalComments: "none",
  logLevel: "warning",
  metafile: true,
});

// A dependency esbuild inlined by accident would ship unlisted, unaudited
// code. Everything bundled must come from this repository or be one of the
// packages named here: the HTML parser and what it is built on.
const BUNDLED = new Set([
  "css-select", "css-what", "boolbase", "nth-check", "dom-serializer",
  "domelementtype", "domhandler", "domutils", "entities", "htmlparser2",
]);
/** Package directory and name of a file under node_modules. */
function packageOf(file) {
  const marker = "node_modules/";
  const at = file.lastIndexOf(marker);
  const parts = file.slice(at + marker.length).split("/");
  const name = parts[0].startsWith("@") ? `${parts[0]}/${parts[1]}` : parts[0];
  return { name, dir: path.resolve(here, file.slice(0, at + marker.length) + name) };
}
const bundled = new Map();
const unexpected = [];
for (const file of Object.keys(result.metafile.inputs)) {
  if (!file.includes("node_modules")) continue;
  const { name, dir } = packageOf(file);
  if (BUNDLED.has(name)) bundled.set(dir, name);
  else unexpected.push(file);
}
if (unexpected.length > 0) {
  console.error("build: bundled files from node_modules (add the package to dependencies):");
  for (const file of unexpected) console.error(`  ${file}`);
  process.exit(1);
}

// css-what and domutils must be versions without open advisories.
// Their licences ask that the notice travel with the code.
const notices = [];
for (const [dir, name] of [...bundled].sort((a, b) => a[1].localeCompare(b[1]))) {
  const meta = JSON.parse(readFileSync(path.join(dir, "package.json"), "utf-8"));
  const [major, minor] = meta.version.split(".").map(Number);
  const least = { "css-what": [8, 1, "GHSA-2xp8-p559-r942"], domutils: [4, 1, "GHSA-42h4-gpjh-8xhf"] }[name];
  if (least && (major < least[0] || (major === least[0] && minor < least[1]))) {
    console.error(`build: ${name} ${meta.version} would be bundled; ${least[0]}.${least[1]}.0 or later is required (${least[2]}).`);
    process.exit(1);
  }
  const licenceFile = readdirSync(dir).find((f) => /^licen[cs]e(\.|$)/i.test(f));
  const text = licenceFile ? readFileSync(path.join(dir, licenceFile), "utf-8").trim() : `Licence: ${meta.license}`;
  notices.push(`${meta.name} ${meta.version} (${meta.license})\n${"-".repeat(60)}\n${text}\n`);
}
if (!existsSync(path.join(here, "dist"))) process.exit(1);
writeFileSync(
  path.join(here, "dist", "THIRD-PARTY-LICENSES.txt"),
  `@icjia/metapeek-cli bundles the packages below. Each is the work of its own authors,\nused under the licence shown.\n\n${notices.join("\n")}`,
);

const outputs = Object.entries(result.metafile.outputs);
const bytes = outputs.reduce((sum, [, o]) => sum + o.bytes, 0);
console.log(`build: dist/ — ${outputs.length} files, ${(bytes / 1024).toFixed(0)} kB`);
