import { mkdtempSync, readdirSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { buildPlugin } from "./build-plugin.ts";

const fixtures = join(import.meta.dirname, "..", "packages", "host", "test", "fixtures");

const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

const out = () => {
  const root = mkdtempSync(join(tmpdir(), "build-plugin-"));
  roots.push(root);
  return root;
};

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
    "bundles %s into <out>/<version>/ with the one effect copy its own directory resolves, also for kernel-api's imports of effect, and records the versions it bundled in package.json",
    async (fixture, name, effect) => {
      const dir = out();
      const built = await buildPlugin(join(fixtures, fixture), dir);
      expect(built).toEqual({
        version: expect.stringMatching(/^[0-9a-f]{12}$/u),
        dir: join(dir, built.version),
      });
      expect(readdirSync(dir)).toEqual([built.version]);
      expect(readdirSync(built.dir).toSorted()).toEqual(["index.js", "package.json"]);
      expect(JSON.parse(readFileSync(join(built.dir, "package.json"), "utf8"))).toStrictEqual({
        name,
        type: "module",
        pico: { entry: "index.js", kernelApi: "0.1.0", effect },
      });
      expect(effectCopies(readFileSync(join(built.dir, "index.js"), "utf8"))).toEqual([
        `effect@${effect}`,
      ]);
    },
  );

  it("names the version by the content it builds, so building the same package again gives the same directory and another package another", async () => {
    const dir = out();
    const first = await buildPlugin(join(fixtures, "plugin-boom"), dir);
    const again = await buildPlugin(join(fixtures, "plugin-boom"), dir);
    const other = await buildPlugin(join(fixtures, "plugin-hang"), dir);
    expect(again).toEqual(first);
    expect(other.version).not.toBe(first.version);
    expect(readdirSync(dir).toSorted()).toEqual([first.version, other.version].toSorted());
  });
});
