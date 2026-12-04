import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Host from "@pico/host";
import { bootFailure, booted, fieldsOf, homeWith, roots, statusOf } from "../test/boot.ts";

const conflict = (error: unknown) =>
  error instanceof Host.PluginConflict ? fieldsOf(error.reason) : error;

describe("Host.layer", () => {
  it.effect("fails the boot naming every directory that defines the same plugin id", () =>
    Effect.gen(function* () {
      const twins = yield* homeWith({ user: { twin: `${roots.malformed}/twin` } });
      expect(conflict(yield* bootFailure(twins, roots.twins))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/twin",
        plugins: [
          { _tag: "Directory", id: "test/twin", dir: `${roots.twins}/twin` },
          { _tag: "Directory", id: "test/twin", dir: `${twins}/user/plugins/twin` },
        ],
      });
      const home = yield* homeWith({ user: { fine: `${roots.builtin}/fine` } });
      expect(conflict(yield* bootFailure(home))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/fine",
        plugins: [
          { _tag: "Directory", id: "test/fine", dir: `${roots.builtin}/fine` },
          { _tag: "Directory", id: "test/fine", dir: `${home}/user/plugins/fine` },
        ],
      });
      const unusable = yield* homeWith({ user: { switch: `${roots.builtin}/switch` } });
      expect(conflict(yield* bootFailure(unusable))).toStrictEqual({
        _tag: "DuplicateId",
        id: "test/switch",
        plugins: [
          { _tag: "Directory", id: "test/switch", dir: `${roots.builtin}/switch` },
          { _tag: "Directory", id: "test/switch", dir: `${unusable}/user/plugins/switch` },
        ],
      });
    }),
  );

  it.effect("fails the boot naming the plugins that would start with one name", () =>
    Effect.gen(function* () {
      const user = { notes: `${roots.acme}/notes` };
      const home = yield* homeWith({ user });
      const failure = yield* bootFailure(home, roots.namesakes);
      expect(conflict(failure)).toStrictEqual({
        _tag: "SharedName",
        sharedName: "notes",
        plugins: [
          { _tag: "Directory", id: "pico/notes", dir: `${roots.namesakes}/notes` },
          { _tag: "Directory", id: "acme/notes", dir: `${home}/user/plugins/notes` },
        ],
      });
      expect(failure instanceof Error && failure.message).toBe(
        `pico/notes (${roots.namesakes}/notes), acme/notes (${home}/user/plugins/notes) would all start with the name notes, which names a plugin's data directory, keys and actions`,
      );
      const report = yield* booted(
        yield* homeWith({ user, toml: '[plugins."acme/notes"]\nenabled = false\n' }),
        roots.namesakes,
      );
      expect(statusOf(report, "pico/notes")).toStrictEqual({ _tag: "On" });
      expect(statusOf(report, "acme/notes")).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Disabled", by: "Config" },
      });
    }),
  );

  it.effect(
    "fails the boot naming the host and the directory when a plugin takes the id or the name of a plugin the host defines",
    () =>
      Effect.gen(function* () {
        const taken = yield* bootFailure(yield* homeWith(), roots.usurpers);
        expect(conflict(taken)).toStrictEqual({
          _tag: "DuplicateId",
          id: "pico/config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Directory", id: "pico/config", dir: `${roots.usurpers}/config` },
          ],
        });
        expect(taken instanceof Error && taken.message).toBe(
          `pico/config is defined in more than one place: the host, ${roots.usurpers}/config`,
        );
        const shared = yield* bootFailure(yield* homeWith(), roots.impostors);
        expect(conflict(shared)).toStrictEqual({
          _tag: "SharedName",
          sharedName: "config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Directory", id: "acme/config", dir: `${roots.impostors}/config` },
          ],
        });
        const off = yield* booted(
          yield* homeWith({ toml: '[plugins."acme/config"]\nenabled = false\n' }),
          roots.impostors,
        );
        expect(statusOf(off, "pico/config")).toStrictEqual({ _tag: "On" });
        expect(statusOf(off, "acme/config")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
      }),
  );
});
