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
    const requires = await Promise.all(
      restrictedPreset.map(async (pkg) => {
        const main = manifests.get(pkg);
        expect(main, `${pkg} is in the release`).toBeDefined();
        const { default: definition } = await import(main ?? "");
        return (definition.requires as ReadonlyArray<{ name: string }>).map(
          ({ name }) => [pkg, `@usepico/${name.replace(/^pico\//u, "")}`] as const,
        );
      }),
    );
    const outside = requires
      .flat()
      .filter(
        ([, required]) =>
          !inPreset.has(required) && !["@usepico/daemon", "@usepico/kernel"].includes(required),
      )
      .map(([pkg, required]) => `${pkg} requires ${required}`);
    expect(outside).toStrictEqual([]);
  });

  it("holds runs, so that a restricted start resumes none by itself", () => {
    expect(restrictedPreset).toContain("@usepico/hold-runs");
  });

  it("shows the window why the start is restricted", () => {
    expect(restrictedPreset).toContain("@usepico/restricted-ui");
  });
});
