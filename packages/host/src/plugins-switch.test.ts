import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions, PluginId } from "@pico/plugin-api";
import { Config, Plugins } from "@pico/host/api";
import { booted, homeWith, roots, statusOf } from "../test/boot.ts";
import { textAt } from "../test/files.ts";
import { hosted, probe } from "../test/hosted.ts";

const quiet = PluginId.make("test/quiet");
const strict = PluginId.make("test/strict");

const toml = `# switches
[plugins."test/quiet"] # quiet takes no settings
enabled = true   # on for now
`;

const enable = (plugin: PluginId) => Actions.call(Plugins.actions.enable, { plugin });
const disable = (plugin: PluginId) => Actions.call(Plugins.actions.disable, { plugin });

const failure = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, { onSuccess: () => "it succeeded", onFailure: (error) => error.message });

describe("plugins_enable and plugins_disable", () => {
  it.effect(
    "write enabled in the plugin's table, which the next boot reads, and nothing changes before it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const result = yield* host.call(disable(quiet));
        const after = yield* host.call(Actions.call(Config.actions.get, { plugin: quiet }));
        expect(result).toStrictEqual({ _tag: "Written", revision: after.revision });
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          toml.replace("enabled = true", "enabled = false"),
        );
        expect(statusOf(host.report, "test/quiet")).toStrictEqual({ _tag: "On" });
        const listed = yield* host.call(Actions.call(Plugins.actions.list, {}));
        expect(listed.restartPending).toBe(true);
        expect(statusOf(listed, "test/quiet")).toStrictEqual({ _tag: "On" });
        const next = yield* booted(home);
        expect(statusOf(next, "test/quiet")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
        yield* host.call(enable(quiet));
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(toml);
        expect(statusOf(yield* booted(home), "test/quiet")).toStrictEqual({ _tag: "On" });
      }),
  );

  it.effect(
    "enable only a plugin whose settings in pico.toml decode, naming the field that does not",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        expect(yield* host.call(failure(enable(strict)))).toBe(
          'test/strict rejects these settings: Missing key\n  at ["limit"]',
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(toml);
        const { revision } = yield* host.call(Actions.call(Config.actions.get, { plugin: strict }));
        yield* host.call(
          Actions.call(Config.actions.set, {
            plugin: strict,
            settings: { limit: 2 },
            revision,
          }),
        );
        expect((yield* host.call(enable(strict)))._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          `${toml}\n[plugins."test/strict"]\nlimit = 2\nenabled = true\n`,
        );
      }),
  );

  it.effect(
    "disable a plugin that did not load but gave its id, and refuse to enable it or a plugin of the host",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const unloaded = PluginId.make("test/switch");
        expect(yield* host.call(failure(enable(unloaded)))).toBe(
          "the host cannot check the settings of test/switch: it did not load from the daemon's builtins",
        );
        expect((yield* host.call(disable(unloaded)))._tag).toBe("Written");
        for (const id of ["pico/config", "pico/plugins"]) {
          const plugin = PluginId.make(id);
          const refused = `${id} is part of the host: it is always on and takes no settings`;
          expect(yield* host.call(failure(enable(plugin)))).toBe(refused);
          expect(yield* host.call(failure(disable(plugin)))).toBe(refused);
        }
        expect(yield* host.call(failure(disable(PluginId.make("test/nobody"))))).toBe(
          "no plugin the host found has the id test/nobody",
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          `${toml}\n[plugins."test/switch"]\nenabled = false\n`,
        );
      }),
  );

  it.effect(
    "enable a plugin by its id when a copy of it sits in a directory not named for it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { probe, notes: `${roots.acme}/notes`, "notes-old": `${roots.acme}/notes-old` },
        });
        const host = yield* hosted(home);
        expect((yield* host.call(enable(PluginId.make("acme/notes"))))._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          '[plugins."acme/notes"]\nenabled = true\n',
        );
      }),
  );

  it.effect(
    "act, like config_get and config_set, on the plugin of the host or the builtin when a directory plugin has the same id",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          user: { probe, strict: `${roots.usurpers}/strict`, config: `${roots.usurpers}/config` },
        });
        const host = yield* hosted(home);
        const config = PluginId.make("pico/config");
        const got = yield* host.call(Actions.call(Config.actions.get, { plugin: config }));
        expect(got).toStrictEqual({
          table: {},
          revision: got.revision,
          settings: {},
          restartPending: false,
        });
        expect(yield* host.call(failure(enable(config)))).toBe(
          "pico/config is part of the host: it is always on and takes no settings",
        );
        const { revision } = yield* host.call(Actions.call(Config.actions.get, { plugin: strict }));
        const set = Actions.call(Config.actions.set, {
          plugin: strict,
          settings: { limit: 2 },
          revision,
        });
        expect((yield* host.call(set))._tag).toBe("Written");
        expect((yield* host.call(enable(strict)))._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          '[plugins."test/strict"]\nlimit = 2\nenabled = true\n',
        );
      }),
  );
});
