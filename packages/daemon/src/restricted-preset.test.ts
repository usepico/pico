import { describe, expect, it } from "vitest";
import { restrictedPreset } from "@usepico/daemon/restricted-preset";

const plugins = `${import.meta.dirname}/../../../plugins`;

const manifests = new Map<string, string>();
for await (const file of new Bun.Glob("*/package.json").scan(plugins)) {
  const { name, exports } = await Bun.file(`${plugins}/${file}`).json();
  manifests.set(name, `${plugins}/${file.replace("package.json", "")}${exports["."]}`);
}

describe("the restricted preset", () => {
  it("names only plugins of the release, and none of them requires a plugin outside it", async () => {
    const inPreset = new Set<string>(restrictedPreset);
    const outside: string[] = [];
    for (const pkg of restrictedPreset) {
      const main = manifests.get(pkg);
      expect(main, `${pkg} is in the release`).toBeDefined();
      const { default: definition } = await import(main ?? "");
      for (const { name } of definition.requires as ReadonlyArray<{ name: string }>) {
        const required = `@usepico/${name.replace(/^pico\//u, "")}`;
        if (!inPreset.has(required) && !["@usepico/daemon", "@usepico/kernel"].includes(required))
          outside.push(`${pkg} requires ${required}`);
      }
    }
    expect(outside).toStrictEqual([]);
  });
});
