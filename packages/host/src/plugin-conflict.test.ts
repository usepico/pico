import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  bootDefect,
  booted,
  definitions,
  homeWith,
  inUser,
  roots,
  setUp,
  statusOf,
} from "../test/boot.ts";

const on = { _tag: "On" };
const disabled = { _tag: "Off", reason: { _tag: "Disabled", by: "Config" } };
const off = (reason: object) => ({ _tag: "Off", reason });
const builtin = (id: string) => ({ _tag: "Builtin", id });
const host = (id: string) => ({ _tag: "Host", id });

describe("Host.layer", () => {
  it.effect(
    "boots with a directory plugin that has a builtin's id turned off, whatever its table says, and the builtin as its own table says",
    () =>
      Effect.gen(function* () {
        const user = { fine: `${roots.builtin}/fine` };
        const home = yield* homeWith({ user });
        const report = yield* booted(home, [definitions.fine]);
        const duplicate = off({ _tag: "DuplicateId", plugins: [builtin("test/fine")] });
        expect(report.plugins).toStrictEqual([
          { id: "test/fine", status: on },
          { dir: inUser(home, "fine"), id: "test/fine", status: duplicate },
        ]);
        expect(setUp(report)).toStrictEqual(["test/fine set up"]);
        const switched = yield* homeWith({
          user,
          toml: '[plugins."test/fine"]\nenabled = false\n',
        });
        const quiet = yield* booted(switched, [definitions.fine]);
        expect(quiet.plugins).toStrictEqual([
          { id: "test/fine", status: disabled },
          { dir: inUser(switched, "fine"), id: "test/fine", status: duplicate },
        ]);
        expect(setUp(quiet)).toStrictEqual([]);
      }),
  );

  it.effect(
    "keeps Broken for a directory that did not load and has a builtin's id, a broken builtin included",
    () =>
      Effect.gen(function* () {
        const twins = yield* homeWith({ user: { twin: `${roots.malformed}/twin` } });
        const twin = yield* booted(twins, [definitions.twin]);
        expect(twin.plugins).toStrictEqual([
          { id: "test/twin", status: on },
          {
            dir: inUser(twins, "twin"),
            id: "test/twin",
            status: off({
              _tag: "Broken",
              message:
                'its default export is not a Plugin.define(...) value: Missing key\n  at ["api"]["actions"]',
            }),
          },
        ]);
        const unusable = yield* homeWith({ user: { switch: `${roots.builtin}/switch` } });
        const report = yield* booted(unusable);
        const broken = off({
          _tag: "Broken",
          message:
            "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
        });
        expect(report.plugins.filter((row) => row.id === "test/switch")).toStrictEqual([
          { id: "test/switch", status: broken },
          { dir: inUser(unusable, "switch"), id: "test/switch", status: broken },
        ]);
      }),
  );

  it.effect(
    "turns off a directory plugin that loads and has the id of a broken builtin, which stays Broken",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { switch: `${roots.usurpers}/switch` } });
        const report = yield* booted(home);
        expect(report.plugins.filter((row) => row.id === "test/switch")).toStrictEqual([
          {
            id: "test/switch",
            status: off({
              _tag: "Broken",
              message:
                "its settings declare a field named enabled, which pico.toml keeps for turning a plugin off",
            }),
          },
          {
            dir: inUser(home, "switch"),
            id: "test/switch",
            status: off({ _tag: "DuplicateId", plugins: [builtin("test/switch")] }),
          },
        ]);
      }),
  );

  it.effect(
    "boots with a directory plugin that has the id or the name of a plugin the host defines turned off, whatever its table says, and the host's plugin on",
    () =>
      Effect.gen(function* () {
        const usurped = yield* homeWith({
          user: { config: `${roots.usurpers}/config` },
          toml: '[plugins."pico/config"]\nenabled = false\n',
        });
        const taken = yield* booted(usurped, []);
        expect(taken.hosted).toStrictEqual([
          { _tag: "Host", id: "pico/config", status: on },
          { _tag: "Host", id: "pico/plugins", status: on },
        ]);
        expect(taken.plugins).toStrictEqual([
          {
            dir: inUser(usurped, "config"),
            id: "pico/config",
            status: off({ _tag: "DuplicateId", plugins: [host("pico/config")] }),
          },
        ]);
        expect(taken.warnings).toStrictEqual([{ _tag: "IgnoredTable", id: "pico/config" }]);
        const impostor = { config: `${roots.impostors}/config` };
        const sharing = yield* homeWith({ user: impostor });
        const shared = yield* booted(sharing, []);
        expect(statusOf(shared, "pico/config")).toStrictEqual(on);
        expect(shared.plugins).toStrictEqual([
          {
            dir: inUser(sharing, "config"),
            id: "acme/config",
            status: off({ _tag: "SharedName", name: "config", plugins: [host("pico/config")] }),
          },
        ]);
        const offAnyway = yield* booted(
          yield* homeWith({ user: impostor, toml: '[plugins."acme/config"]\nenabled = false\n' }),
          [],
        );
        expect(statusOf(offAnyway, "acme/config")).toStrictEqual(disabled);
      }),
  );

  it.effect(
    "boots with a directory plugin that would start with the name of a builtin that starts turned off, and starts it while the builtin stays off",
    () =>
      Effect.gen(function* () {
        const user = { notes: `${roots.acme}/notes` };
        const home = yield* homeWith({ user });
        const report = yield* booted(home, [definitions.namesake]);
        expect(report.plugins).toStrictEqual([
          { id: "pico/notes", status: on },
          {
            dir: inUser(home, "notes"),
            id: "acme/notes",
            status: off({ _tag: "SharedName", name: "notes", plugins: [builtin("pico/notes")] }),
          },
        ]);
        expect(setUp(report)).toStrictEqual(["pico/notes set up"]);
        const quiet = yield* booted(
          yield* homeWith({ user, toml: '[plugins."acme/notes"]\nenabled = false\n' }),
          [definitions.namesake],
        );
        expect(statusOf(quiet, "pico/notes")).toStrictEqual(on);
        expect(statusOf(quiet, "acme/notes")).toStrictEqual(disabled);
        const yielded = yield* booted(
          yield* homeWith({ user, toml: '[plugins."pico/notes"]\nenabled = false\n' }),
          [definitions.namesake],
        );
        expect(statusOf(yielded, "pico/notes")).toStrictEqual(disabled);
        expect(statusOf(yielded, "acme/notes")).toStrictEqual(on);
        expect(setUp(yielded)).toStrictEqual(["acme/notes set up"]);
      }),
  );

  it.effect(
    "turns off with Requires a plugin that requires a directory plugin a shared name turned off, and keeps on one that requires an id a directory plugin duplicates, since that id names the builtin",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            notes: `${roots.acme}/notes`,
            digest: `${roots.acme}/digest`,
            strict: `${roots.usurpers}/strict`,
            needy: `${roots.builtin}/needy`,
          },
          toml: '[plugins."test/strict"]\nlimit = 1\n',
        });
        const report = yield* booted(home, [definitions.namesake, definitions.strict]);
        expect(statusOf(report, "acme/notes")).toMatchObject({ reason: { _tag: "SharedName" } });
        expect(statusOf(report, "acme/digest")).toStrictEqual(
          off({ _tag: "Requires", plugins: ["acme/notes"] }),
        );
        expect(report.plugins.filter((row) => row.id === "test/strict")).toStrictEqual([
          { id: "test/strict", status: on },
          {
            dir: inUser(home, "strict"),
            id: "test/strict",
            status: off({ _tag: "DuplicateId", plugins: [builtin("test/strict")] }),
          },
        ]);
        expect(statusOf(report, "test/needy")).toStrictEqual(on);
        expect(setUp(report)).toStrictEqual([
          "pico/notes set up",
          "test/strict set up",
          "test/needy set up",
        ]);
      }),
  );

  it.effect(
    "dies of a defect, naming each place, when the host's plugins and the builtins share an id or a name among themselves",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        expect(yield* bootDefect(home, [definitions.usurper])).toBe(
          "pico/config is defined in more than one place: the host, the daemon's builtins",
        );
        expect(yield* bootDefect(home, [definitions.twin, definitions.twin])).toBe(
          "test/twin is defined in more than one place: the daemon's builtins, the daemon's builtins",
        );
        expect(yield* bootDefect(home, [definitions.impostor])).toBe(
          "pico/config (the host), acme/config (the daemon's builtins) would all start with the name config, which names a plugin's data directory, keys and actions",
        );
        expect(yield* bootDefect(home, [definitions.namesake, definitions.notes])).toBe(
          "pico/notes (the daemon's builtins), acme/notes (the daemon's builtins) would all start with the name notes, which names a plugin's data directory, keys and actions",
        );
      }),
  );
});
