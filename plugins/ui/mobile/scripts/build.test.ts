import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "@usepico/ui-mobile/build";

let dir = "";
let html = "";
let code = "";
let appHtml = "";
let appCode = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mobile-build-"));
  await build(dir);
  html = await Bun.file(join(dir, "index.html")).text();
  code = await Bun.file(join(dir, "page.js")).text();
  appHtml = await Bun.file(join(dir, "app/index.html")).text();
  appCode = await Bun.file(join(dir, "app/page.js")).text();
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const importsOf = (source: string) =>
  new Bun.Transpiler({ loader: "js" }).scanImports(source).map(({ path }) => path);

it("is two pages, each with its index.html and one page.js that holds its own copy of effect, and nothing else", () => {
  expect([...new Bun.Glob("**/*").scanSync(dir)].toSorted()).toStrictEqual([
    "app/index.html",
    "app/page.js",
    "index.html",
    "page.js",
  ]);
  expect([importsOf(code), importsOf(appCode)]).toStrictEqual([[], []]);
});

it("lets each page run its own file and no inline script, and dial a relay and a pico on this machine", () => {
  for (const page of [html, appHtml]) {
    expect(page).not.toMatch(/<script(?![^>]* src=)/u);
    const [, sources = ""] = /script-src ([^;]*);/u.exec(page) ?? [];
    expect(sources.split(" ").toSorted()).toStrictEqual(["'self'", "'wasm-unsafe-eval'"]);
    expect(page).toContain("connect-src 'self' ws://127.0.0.1:* ws://localhost:* wss:");
  }
});

it("has what a host's web view shows while it has no page of its own, and the app's own page has the hosts and the form that adds one, and neither has pico's own plugins", () => {
  for (const id of ["getting", "pages"]) expect(html).toContain(`id="${id}"`);
  for (const id of ["hosts", "pair"]) expect(appHtml).toContain(`id="${id}"`);
  expect([html, appHtml].some((page) => page.includes('id="bar"'))).toBe(false);
});
