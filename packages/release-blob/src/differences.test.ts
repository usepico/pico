// @effect-diagnostics nodeBuiltinImport:off
import { chmodSync, readFileSync, rmSync, symlinkSync } from "node:fs";
import { join } from "node:path";
import { describe, expect, it } from "vitest";
import { fresh, packStage, stageOf } from "../test/helpers.ts";
import { writeFile } from "../test/stage.ts";
import { decodeIndex, differences } from "./index.ts";

const indexOf = (stage: string) => {
  const packed = packStage(stage);
  return decodeIndex(readFileSync(packed.indexFile));
};

describe("what differs between a folder and an index", () => {
  it("names no path for the folder the index was packed from, whatever its modes", () => {
    const stage = stageOf(fresh());
    const index = indexOf(stage);
    expect(differences(index, "release", join(stage, "release"))).toEqual([]);
    chmodSync(join(stage, "release", "lib", "a.js"), 0o600);
    expect(differences(index, "release", join(stage, "release"))).toEqual([]);
  });

  it("names a changed file, an added one, a removed one, and a link with another target", () => {
    const packed = stageOf(fresh());
    const index = indexOf(packed);
    const other = stageOf(fresh());
    writeFile(join(other, "release", "lib", "b.js"), "export const b = 3;\n");
    writeFile(join(other, "release", "new.js"), "new\n");
    rmSync(join(other, "release", "lib", "a.js"));
    rmSync(join(other, "release", "a-link.js"));
    symlinkSync("lib/b.js", join(other, "release", "a-link.js"), "file");
    expect(differences(index, "release", join(other, "release"))).toEqual([
      "release/a-link.js",
      "release/lib/a.js",
      "release/lib/b.js",
      "release/new.js",
    ]);
  });

  it("names every path of the prefix when the folder is missing, and none of another prefix", () => {
    const stage = stageOf(fresh());
    const index = indexOf(stage);
    expect(differences(index, "app", join(stage, "nowhere"))).toEqual(["app", "app/main.js"]);
  });
});
