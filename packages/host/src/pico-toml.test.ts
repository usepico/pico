import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { bootFailure, booted, fieldsOf, homeWith, statusOf } from "../test/boot.ts";

describe("Host.layer reading pico.toml", () => {
  it.effect("fails the boot with the line and column where pico.toml stops parsing", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({
        toml: '[plugins."test/fine"]\nlimit = 3\ngreeting = = "Hi"\n',
      });
      const error = yield* bootFailure(home);
      expect(fieldsOf(error)).toStrictEqual({
        _tag: "BadConfig",
        file: `${home}/user/pico.toml`,
        problem: "Invalid value '='",
        at: { line: 3, column: 13 },
      });
      expect(error.message).toBe(`${home}/user/pico.toml at line 3, column 13: Invalid value '='`);
    }),
  );

  it.effect("warns about each top-level key other than plugins, and boots", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({
          toml: 'title = "mine"\n\n[models]\ndefault = "fast"\n\n[plugins."test/fine"]\nlimit = 2\n\n[relay]\nurl = "wss://relay.example"\n',
        }),
      );
      expect(report.warnings).toStrictEqual([
        { _tag: "UnknownKey", key: "title" },
        { _tag: "UnknownKey", key: "models" },
        { _tag: "UnknownKey", key: "relay" },
      ]);
      expect(statusOf(report, "test/fine")).toStrictEqual({ _tag: "On" });
    }),
  );

  it.effect("fails the boot when plugins in pico.toml is not a table", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml: 'plugins = ["test/fine"]\n' });
      expect(fieldsOf(yield* bootFailure(home))).toStrictEqual({
        _tag: "BadConfig",
        file: `${home}/user/pico.toml`,
        problem:
          'plugins must be a table of one table per plugin, such as [plugins."pico/guard"], but it is ["test/fine"]',
      });
    }),
  );

  it.effect("turns a plugin off when its entry under plugins is not a table", () =>
    Effect.gen(function* () {
      const report = yield* booted(
        yield* homeWith({
          toml: '[plugins]\n"test/quiet" = false\n"test/fine" = 2026-01-02T03:04:05Z\n',
        }),
      );
      expect(statusOf(report, "test/quiet")).toStrictEqual({
        _tag: "Off",
        reason: {
          _tag: "BadSettings",
          message: '[plugins."test/quiet"] must be a table, but it is false',
        },
      });
      expect(statusOf(report, "test/fine")).toStrictEqual({
        _tag: "Off",
        reason: {
          _tag: "BadSettings",
          message: '[plugins."test/fine"] must be a table, but it is 2026-01-02T03:04:05.000Z',
        },
      });
      expect(report.setups).toStrictEqual([]);
    }),
  );
});
