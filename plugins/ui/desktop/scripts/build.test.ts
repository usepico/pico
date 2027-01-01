import { expect, it } from "@effect/vitest";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { build } from "@usepico/ui-desktop/build";
import shell from "@usepico/ui-desktop/shell";

const repository = join(import.meta.dirname, "../../../..");

it("builds the app as a loader with a copy of the window code, which the page of each start brings byte for byte, and which names no path of the machine that built it", async () => {
  const out = mkdtempSync(join(tmpdir(), "desktop-build-"));
  try {
    await build(out);
    const copy = (name: string) => readFileSync(join(out, "window", name));
    for (const name of ["main.js", "preload.cjs"] as const) {
      expect(shell.files[name]).toStrictEqual(new Uint8Array(copy(name)));
      expect(copy(name).toString("utf8")).not.toContain(repository);
    }
    expect(copy("preload.cjs").toString("utf8")).not.toMatch(/^\s*(?:import|export)\b/mu);
    const loader = readFileSync(join(out, "main.js"), "utf8");
    expect(loader.length).toBeLessThan(10_000);
    expect(JSON.parse(readFileSync(join(out, "package.json"), "utf8"))).toMatchObject({
      main: "main.js",
      type: "module",
    });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
