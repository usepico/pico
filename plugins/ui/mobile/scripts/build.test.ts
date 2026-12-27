import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "@usepico/ui-mobile/build";

let dir = "";
let html = "";
let code = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mobile-build-"));
  await build(dir);
  html = await Bun.file(join(dir, "index.html")).text();
  code = await Bun.file(join(dir, "page.js")).text();
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

it("is index.html and one page.js that holds its own copy of effect, and nothing else", async () => {
  expect([...new Bun.Glob("*").scanSync(dir)].toSorted()).toStrictEqual(["index.html", "page.js"]);
  const imported = new Bun.Transpiler({ loader: "js" }).scanImports(code).map(({ path }) => path);
  expect(imported).toStrictEqual([]);
});

it("lets the page run its own file and no inline script, and dial a relay and a pico on this machine", () => {
  expect(html).not.toMatch(/<script(?![^>]* src=)/u);
  const [, sources = ""] = /script-src ([^;]*);/u.exec(html) ?? [];
  expect(sources.split(" ").toSorted()).toStrictEqual(["'self'", "'wasm-unsafe-eval'"]);
  expect(html).toContain("connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss:");
});

it("has what the app's own page shows and nothing of pico's own plugins", () => {
  for (const id of ["getting", "pages", "pair"]) expect(html).toContain(`id="${id}"`);
  expect(html).not.toContain('id="bar"');
});
