import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Host from "@pico/host";
import { bootFailure, booted, fieldsOf, homeWith, roots, statusOf } from "../test/boot.ts";

const conflict = (error: unknown) =>
  error instanceof Host.PluginConflict ? fieldsOf(error.reason) : error;

describe("Host.layer", () => {
  it.effect("fails the boot naming every directory that defines the same plugin id", () =>
    Effect.gen(function* () {
      expect(conflict(yield* bootFailure(yield* homeWith(), roots.twins))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/twin",
        dirs: [`${roots.twins}/one`, `${roots.twins}/three`, `${roots.twins}/two`],
      });
      const home = yield* homeWith({ user: { fine: `${roots.builtin}/fine` } });
      expect(conflict(yield* bootFailure(home))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/fine",
        dirs: [`${roots.builtin}/fine`, `${home}/user/plugins/fine`],
      });
      const unusable = yield* homeWith({ user: { switch: `${roots.builtin}/switch` } });
      expect(conflict(yield* bootFailure(unusable))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/switch",
        dirs: [`${roots.builtin}/switch`, `${unusable}/user/plugins/switch`],
      });
    }),
  );

  it.effect("fails the boot naming the plugins that would start with one name", () =>
    Effect.gen(function* () {
      expect(conflict(yield* bootFailure(yield* homeWith(), roots.namesakes))).toStrictEqual({
        _tag: "SharedName",
        sharedName: "notes",
        plugins: [
          { id: "first/notes", dir: `${roots.namesakes}/first` },
          { id: "second/notes", dir: `${roots.namesakes}/second` },
        ],
      });
      const report = yield* booted(
        yield* homeWith({ toml: '[plugins."second/notes"]\nenabled = false\n' }),
        roots.namesakes,
      );
      expect(statusOf(report, "first/notes")).toStrictEqual({ _tag: "On" });
      expect(statusOf(report, "second/notes")).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Disabled" },
      });
    }),
  );
});
