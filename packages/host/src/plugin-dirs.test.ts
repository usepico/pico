import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { bootFailure, booted, homeWith, roots, setUp } from "../test/boot.ts";

describe("Host.layer finding plugins", () => {
  it.effect(
    "reads each directory in <home>/user/plugins after the built-in root, and skips files, node_modules and names that start with a dot",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            notes: `${roots.namesakes}/first`,
            node_modules: `${roots.twins}/one`,
            ".draft": `${roots.twins}/two`,
            "notes.json": `${roots.builtin}/fine/package.json`,
            gone: `${roots.builtin}/gone`,
          },
        });
        const report = yield* booted(home);
        expect(report.plugins.map(({ dir }) => dir.slice(dir.lastIndexOf("/") + 1))).toStrictEqual([
          "bare",
          "broken",
          "fine",
          "loose",
          "needy",
          "quiet",
          "stray",
          "strict",
          "switch",
          "gone",
          "notes",
        ]);
        expect(report.plugins.slice(-2)).toStrictEqual([
          {
            dir: `${home}/user/plugins/gone`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message: `NotFound: FileSystem.stat (${home}/user/plugins/gone)`,
              },
            },
          },
          { dir: `${home}/user/plugins/notes`, id: "first/notes", status: { _tag: "On" } },
        ]);
      }),
  );

  it.effect("fails the boot when the built-in root does not exist", () =>
    Effect.gen(function* () {
      const error = yield* bootFailure(yield* homeWith(), `${roots.builtin}/missing`);
      expect(error._tag).toBe("PlatformError");
    }),
  );

  it.effect(
    "turns off a plugin whose path has a ?, which Bun cannot import from, and says so without importing anything",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            "hello?world": `${roots.namesakes}/first`,
            "hello.ts": `${roots.namesakes}/second/src/index.ts`,
          },
        });
        const report = yield* booted(home);
        expect(report.plugins.filter(({ dir }) => dir.startsWith(home))).toStrictEqual([
          {
            dir: `${home}/user/plugins/hello?world`,
            status: {
              _tag: "Off",
              reason: {
                _tag: "Broken",
                message:
                  "its src/index.ts failed to import: Bun cannot import a module whose path contains ?",
              },
            },
          },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up", "test/quiet set up"]);
      }),
  );
});
