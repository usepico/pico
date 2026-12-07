import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@pico/plugin-api";
import { Plugins } from "@pico/host/api";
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
import { hosted, probe } from "../test/hosted.ts";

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

describe("Host.layer with plugins that core finds in conflict", () => {
  it.effect(
    "boots with a directory plugin that defines an action of a builtin or of the host turned off before its setup, and the builtin and the host answer their actions",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: {
            probe,
            thief: `${roots.thieves}/thief`,
            lister: `${roots.thieves}/lister`,
          },
        });
        const { client, report } = yield* hosted(home, { builtins: [definitions.fine] });
        expect(report.plugins).toMatchObject([
          { _tag: "Host", id: "pico/config", status: on },
          { _tag: "Host", id: "pico/plugins", status: on },
          { _tag: "Builtin", id: "test/fine", status: on },
          {
            dir: inUser(home, "lister"),
            status: off({
              _tag: "DuplicateAction",
              action: "plugins_list",
              plugins: ["pico/plugins"],
            }),
          },
          { dir: inUser(home, "probe"), status: on },
          {
            dir: inUser(home, "thief"),
            status: off({ _tag: "DuplicateAction", action: "fine_show", plugins: ["test/fine"] }),
          },
        ]);
        expect(yield* client.call("fine_show", {})).toMatchObject({
          _tag: "Success",
          output: { dir: `${home}/data/fine` },
        });
        expect(yield* client.call("plugins_list", {})).toMatchObject({
          _tag: "Success",
          output: { restartPending: false },
        });
      }),
  );

  it.effect(
    "boots with both directory plugins that define one action name turned off, and with the directory plugins whose requires form a cycle turned off, and those that require them",
    () =>
      Effect.gen(function* () {
        const readers = yield* homeWith({
          user: { one: `${roots.readers}/one`, two: `${roots.readers}/two` },
        });
        const read = yield* booted(readers, []);
        expect(read.plugins).toStrictEqual([
          {
            dir: inUser(readers, "one"),
            id: "acme/one",
            status: off({ _tag: "DuplicateAction", action: "read", plugins: ["acme/two"] }),
          },
          {
            dir: inUser(readers, "two"),
            id: "acme/two",
            status: off({ _tag: "DuplicateAction", action: "read", plugins: ["acme/one"] }),
          },
        ]);
        const rings = yield* homeWith({
          user: {
            ping: `${roots.rings}/ping`,
            pong: `${roots.rings}/pong`,
            watcher: `${roots.rings}/watcher`,
          },
        });
        const cycle = yield* booted(rings, []);
        expect(cycle.plugins).toStrictEqual([
          {
            dir: inUser(rings, "ping"),
            id: "acme/ping",
            status: off({ _tag: "RequiresCycle", plugins: ["acme/pong"] }),
          },
          {
            dir: inUser(rings, "pong"),
            id: "acme/pong",
            status: off({ _tag: "RequiresCycle", plugins: ["acme/ping"] }),
          },
          {
            dir: inUser(rings, "watcher"),
            id: "acme/watcher",
            status: off({ _tag: "Requires", plugins: ["acme/ping"] }),
          },
        ]);
        expect([...setUp(read), ...setUp(cycle)]).toStrictEqual([]);
      }),
  );

  it.effect(
    "stops after its setup a directory plugin that registers a builtin's provider name, and the plugins that require it, dependents first and before recovery, so their work never starts",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { rival: `${roots.models}/rival`, fan: `${roots.models}/fan` },
        });
        const report = yield* booted(home, [definitions.model]);
        expect(report.plugins).toStrictEqual([
          { id: "test/model", status: on },
          {
            dir: inUser(home, "fan"),
            id: "acme/fan",
            status: off({ _tag: "Requires", plugins: ["acme/rival"] }),
          },
          {
            dir: inUser(home, "rival"),
            id: "acme/rival",
            status: off({ _tag: "DuplicateProvider", provider: "model", plugins: ["test/model"] }),
          },
        ]);
        expect(setUp(report).filter((line) => String(line).startsWith("acme/"))).toStrictEqual([
          "acme/rival set up",
          "acme/fan set up",
          "acme/fan stopped",
          "acme/rival stopped",
        ]);
        expect(report.steps.slice(-4)).toStrictEqual([
          { _tag: "Stop", plugin: "acme/fan" },
          { _tag: "Stop", plugin: "acme/rival" },
          { _tag: "Recover" },
          { _tag: "StartWork" },
        ]);
      }),
  );

  it.effect(
    "turns off after its setup a directory plugin whose hooks contradict a builtin's order, and leaves its handlers out of plugins_hooks",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe, pusher: `${roots.hooked}/pusher` } });
        const host = yield* hosted(home, { builtins: [definitions.first] });
        expect(statusOf({ plugins: host.report.plugins }, "acme/pusher")).toStrictEqual(
          off({
            _tag: "HookOrder",
            hook: "action.call",
            conflict: "wildcard",
            plugins: ["test/first"],
          }),
        );
        expect(yield* host.call(Actions.call(Plugins.actions.hooks, {}))).toContainEqual({
          hook: "action.call",
          handlers: [{ plugin: "test/first", rule: { _tag: "Exists", target: "/action" } }],
        });
      }),
  );

  it.effect(
    "turns off after their setups both directory plugins that register one provider name",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { rival: `${roots.models}/rival`, other: `${roots.models}/other` },
        });
        const report = yield* booted(home, []);
        const duplicate = (plugins: ReadonlyArray<string>) =>
          off({ _tag: "DuplicateProvider", provider: "model", plugins });
        expect(report.plugins).toStrictEqual([
          { dir: inUser(home, "other"), id: "acme/other", status: duplicate(["acme/rival"]) },
          { dir: inUser(home, "rival"), id: "acme/rival", status: duplicate(["acme/other"]) },
        ]);
        expect(setUp(report).filter((line) => String(line).endsWith("stopped"))).toStrictEqual([
          "acme/rival stopped",
          "acme/other stopped",
        ]);
      }),
  );

  it.effect(
    "dies of a defect when builtins and the host's plugins conflict among themselves: an action name, requires in a cycle, a provider name, or a hook order",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith();
        expect(
          yield* Effect.all([
            bootDefect(home, [definitions.lister]),
            bootDefect(home, [definitions.fine, definitions.thief]),
            bootDefect(home, [definitions.ping, definitions.pong]),
            bootDefect(home, [definitions.model, definitions.other]),
            bootDefect(home, [definitions.first, definitions.pusher]),
          ]),
        ).toStrictEqual([
          "plugins_list is defined by both pico/plugins and acme/lister",
          "fine_show is defined by both test/fine and acme/thief",
          "requires form a cycle: acme/ping requires acme/pong requires acme/ping",
          "the provider model is registered by both acme/other and test/model",
          'the action.call handlers of acme/pusher, test/first ask for an order their groups ("*") contradict',
        ]);
      }),
  );
});
