import { createHash } from "node:crypto";
import { existsSync } from "node:fs";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, expect, it } from "vitest";
import { build } from "@usepico/ui-mobile/build";

let dir = "";
let html = "";
beforeAll(async () => {
  dir = await mkdtemp(join(tmpdir(), "mobile-build-"));
  await build(dir);
  html = await Bun.file(join(dir, "index.html")).text();
}, 60_000);
afterAll(() => rm(dir, { recursive: true, force: true }));

const inlineScripts = () =>
  [...html.matchAll(/<script(?![^>]* src=)[^>]*>(.*?)<\/script>/gsu)].map(([, text = ""]) => text);

// The file beside the page that its import map gives an import of name.
const fileOf = (name: string) => {
  const [map = '{"imports":{}}'] = inlineScripts();
  const { imports }: { readonly imports: Readonly<Record<string, string>> } = JSON.parse(map);
  return join(dir, imports[name] ?? "not in the map");
};

it("leaves every import of effect in the phone's page.js to the import map, whose files are beside it", async () => {
  const code = await Bun.file(join(dir, "page.js")).text();
  const imported = new Bun.Transpiler({ loader: "js" }).scanImports(code).map(({ path }) => path);
  expect(imported).toContain("effect/Effect");
  expect(imported.filter((name) => !existsSync(fileOf(name)))).toEqual([]);
});

it("gives a bundle effect's barrels too, that of effect itself and those of its areas", () => {
  for (const name of ["effect", "effect/ui", "effect/sql"])
    expect(existsSync(fileOf(name))).toBe(true);
});

it("lets the phone's page run its import map and no other inline script", () => {
  const hashes = inlineScripts().map(
    (text) => `'sha256-${createHash("sha256").update(text).digest("base64")}'`,
  );
  const [, sources = ""] = /script-src ([^;]*);/u.exec(html) ?? [];
  expect(hashes).toHaveLength(1);
  expect(
    sources.split(" ").filter((source) => /^'(?:sha|nonce|unsafe-inline)/u.test(source)),
  ).toEqual(hashes);
});
