import { expect, it } from "@effect/vitest";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, realpathSync, rmSync, writeFileSync } from "node:fs";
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
    expect(Buffer.from(shell.files["package.json"] ?? "").toString("utf8")).toBe(
      '{"type":"module"}\n',
    );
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

it("builds a loader that runs the copy of the window code beside it, in a home with no page", async () => {
  const out = realpathSync(mkdtempSync(join(tmpdir(), "desktop-loader-")));
  try {
    await build(out);
    writeFileSync(
      join(out, "window", "main.js"),
      "export default (context) => console.log(JSON.stringify(context));\n",
    );
    const run = spawnSync(process.execPath, [join(out, "main.js"), "--home", join(out, "home")], {
      encoding: "utf8",
    });
    expect(JSON.parse(run.stdout)).toStrictEqual({ dir: join(out, "window") });
  } finally {
    rmSync(out, { recursive: true, force: true });
  }
});
