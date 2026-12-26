import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { buildSharedEffect, moduleAt } from "./shared-effect.ts";

it.each([
  ["Effect.js", { name: "effect/Effect", url: "./effect/Effect.js" }],
  ["index.js", { name: "effect", url: "./effect/index.js" }],
  [
    "ui/html/HtmlFiles.js",
    { name: "effect/ui/html/HtmlFiles", url: "./effect/ui/html/HtmlFiles.js" },
  ],
  [
    "ui\\html\\HtmlFiles.js",
    { name: "effect/ui/html/HtmlFiles", url: "./effect/ui/html/HtmlFiles.js" },
  ],
  ["ui\\html\\index.js", { name: "effect/ui/html", url: "./effect/ui/html/index.js" }],
])(
  "gives the module of effect at %s its import name and its URL, both with forward slashes",
  (path, module) => {
    expect(moduleAt(path)).toStrictEqual(module);
  },
);

describe("the modules of effect written beside the page", () => {
  let out = "";
  let tag = "";
  beforeAll(async () => {
    out = await mkdtemp(join(tmpdir(), "shared-effect-"));
    ({ tag } = await buildSharedEffect(out));
  }, 60_000);
  afterAll(() => rm(out, { recursive: true, force: true }));

  it("are those a browser can run, and one that needs Node is neither written nor in the import map", async () => {
    const written = (name: string) => Bun.file(join(out, "effect/ui/html", `${name}.js`)).exists();
    expect([tag.includes('"effect/ui/html/Html"'), await written("Html")]).toEqual([true, true]);
    expect([tag.includes("HtmlServerVite"), await written("HtmlServerVite")]).toEqual([
      false,
      false,
    ]);
  });

  it("hold one copy of effect between them: a barrel gives the functions of the module it exports", async () => {
    const module = (path: string) => import(join(out, "effect", path));
    const [root, effect, area, html] = await Promise.all(
      ["index.js", "Effect.js", "ui/html/index.js", "ui/html/Html.js"].map(module),
    );
    expect(root.Effect.succeed).toBe(effect.succeed);
    expect(area.Html.component).toBe(html.component);
  });
});
