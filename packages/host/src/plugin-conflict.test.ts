import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Host from "@pico/host";
import {
  bootFailure,
  booted,
  definitions,
  fieldsOf,
  homeWith,
  roots,
  statusOf,
} from "../test/boot.ts";

const conflict = (error: unknown) =>
  error instanceof Host.PluginConflict ? fieldsOf(error.reason) : error;

describe("Host.layer", () => {
  it.effect(
    "fails the boot naming every place that defines the same plugin id, a builtin and a directory",
    () =>
      Effect.gen(function* () {
        const twins = yield* homeWith({ user: { twin: `${roots.malformed}/twin` } });
        expect(conflict(yield* bootFailure(twins, [definitions.twin]))).toStrictEqual({
          _tag: "DuplicateId",
          id: "test/twin",
          plugins: [
            { _tag: "Builtin", id: "test/twin" },
            { _tag: "Directory", id: "test/twin", dir: `${twins}/user/plugins/twin` },
          ],
        });
        const home = yield* homeWith({ user: { fine: `${roots.builtin}/fine` } });
        const failure = yield* bootFailure(home);
        expect(conflict(failure)).toStrictEqual({
          _tag: "DuplicateId",
          id: "test/fine",
          plugins: [
            { _tag: "Builtin", id: "test/fine" },
            { _tag: "Directory", id: "test/fine", dir: `${home}/user/plugins/fine` },
          ],
        });
        expect(failure instanceof Error && failure.message).toBe(
          `test/fine is defined in more than one place: the daemon's builtins, ${home}/user/plugins/fine`,
        );
        const unusable = yield* homeWith({ user: { switch: `${roots.builtin}/switch` } });
        expect(conflict(yield* bootFailure(unusable))).toStrictEqual({
          _tag: "DuplicateId",
          id: "test/switch",
          plugins: [
            { _tag: "Builtin", id: "test/switch" },
            { _tag: "Directory", id: "test/switch", dir: `${unusable}/user/plugins/switch` },
          ],
        });
      }),
  );

  it.effect("fails the boot naming the plugins that would start with one name", () =>
    Effect.gen(function* () {
      const user = { notes: `${roots.acme}/notes` };
      const home = yield* homeWith({ user });
      const failure = yield* bootFailure(home, [definitions.namesake]);
      expect(conflict(failure)).toStrictEqual({
        _tag: "SharedName",
        sharedName: "notes",
        plugins: [
          { _tag: "Builtin", id: "pico/notes" },
          { _tag: "Directory", id: "acme/notes", dir: `${home}/user/plugins/notes` },
        ],
      });
      expect(failure instanceof Error && failure.message).toBe(
        `pico/notes (the daemon's builtins), acme/notes (${home}/user/plugins/notes) would all start with the name notes, which names a plugin's data directory, keys and actions`,
      );
      const report = yield* booted(
        yield* homeWith({ user, toml: '[plugins."acme/notes"]\nenabled = false\n' }),
        [definitions.namesake],
      );
      expect(statusOf(report, "pico/notes")).toStrictEqual({ _tag: "On" });
      expect(statusOf(report, "acme/notes")).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Disabled", by: "Config" },
      });
    }),
  );

  it.effect(
    "fails the boot naming the host and the builtin or directory when a plugin takes the id or the name of a plugin the host defines",
    () =>
      Effect.gen(function* () {
        const taken = yield* bootFailure(yield* homeWith(), [definitions.usurper]);
        expect(conflict(taken)).toStrictEqual({
          _tag: "DuplicateId",
          id: "pico/config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Builtin", id: "pico/config" },
          ],
        });
        expect(taken instanceof Error && taken.message).toBe(
          "pico/config is defined in more than one place: the host, the daemon's builtins",
        );
        const usurped = yield* homeWith({ user: { config: `${roots.usurpers}/config` } });
        expect(conflict(yield* bootFailure(usurped, []))).toStrictEqual({
          _tag: "DuplicateId",
          id: "pico/config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Directory", id: "pico/config", dir: `${usurped}/user/plugins/config` },
          ],
        });
        const impostor = { config: `${roots.impostors}/config` };
        const sharing = yield* homeWith({ user: impostor });
        expect(conflict(yield* bootFailure(sharing, []))).toStrictEqual({
          _tag: "SharedName",
          sharedName: "config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Directory", id: "acme/config", dir: `${sharing}/user/plugins/config` },
          ],
        });
        expect(
          conflict(yield* bootFailure(yield* homeWith(), [definitions.impostor])),
        ).toStrictEqual({
          _tag: "SharedName",
          sharedName: "config",
          plugins: [
            { _tag: "Host", id: "pico/config" },
            { _tag: "Builtin", id: "acme/config" },
          ],
        });
        const off = yield* booted(
          yield* homeWith({ user: impostor, toml: '[plugins."acme/config"]\nenabled = false\n' }),
          [],
        );
        expect(statusOf(off, "pico/config")).toStrictEqual({ _tag: "On" });
        expect(statusOf(off, "acme/config")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
      }),
  );
});
