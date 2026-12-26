import { readdirSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";
import { fixtures, out, roots, tempPackage } from "./test/plugin-package.ts";

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// The effect copies a bundle holds, by the module paths bun build writes above each module.
const effectCopies = (code: string) => [
  ...new Set(
    [...code.matchAll(/\/(effect@[^/]+)\/node_modules\/effect\//gu)].map(([, copy]) => copy),
  ),
];

describe("buildPlugin", () => {
  it.each([
    ["plugin-todo", "@acme/plugin-todo", "4.1.7"],
    ["plugin-audit", "@acme/plugin-audit", "4.2.0"],
  ])(
    "bundles %s into <out>/<version>/ with the one effect copy its own directory resolves, also for kernel-api's imports of effect, beside a package.json naming its entry",
    async (fixture, name, effect) => {
      const dir = out();
      const built = await buildPlugin(join(fixtures, fixture), dir);
      expect(built).toEqual({
        version: expect.stringMatching(/^[0-9a-f]{12}$/u),
        dir: join(dir, built.version),
      });
      expect(readdirSync(dir)).toEqual([built.version]);
      expect(readdirSync(built.dir, { encoding: "utf8", recursive: true }).toSorted()).toEqual([
        "dist",
        "dist/index.js",
        "package.json",
      ]);
      expect(JSON.parse(readFileSync(join(built.dir, "package.json"), "utf8"))).toStrictEqual({
        name,
        type: "module",
        pico: { entry: "dist/index.js" },
      });
      expect(effectCopies(readFileSync(join(built.dir, "dist", "index.js"), "utf8"))).toEqual([
        `effect@${effect}`,
      ]);
    },
    60_000,
  );

  it("names the version by the content it builds, so an edit gives a new version beside the old one", async () => {
    const dir = out();
    const pkg = tempPackage({
      "package.json": JSON.stringify({ name: "@acme/plugin", exports: { ".": "./src/index.ts" } }),
      "src/index.ts": 'export default "before";\n',
    });
    const before = await buildPlugin(pkg, dir);
    writeFileSync(join(pkg, "src", "index.ts"), 'export default "after";\n');
    const after = await buildPlugin(pkg, dir);
    expect(readdirSync(dir).toSorted()).toEqual([before.version, after.version].toSorted());
    expect((await import(join(before.dir, "dist", "index.js"))).default).toBe("before");
    expect((await import(join(after.dir, "dist", "index.js"))).default).toBe("after");
  }, 60_000);
});
