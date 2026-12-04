import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { booted, homeWith, roots, statusOf } from "../test/boot.ts";
import { textAt, writeAt } from "../test/files.ts";
import { hosted, probe } from "../test/hosted.ts";

const fine = PluginId.make("test/fine");
const strict = PluginId.make("test/strict");

const toml = `# pico.toml for a test home
# a second header line

# fine: the plugin under test
[plugins."test/fine"]
enabled = true   # keep it on
limit    = 3     # hand aligned
greeting = "Hi"

[plugins."test/quiet"] # a table with only a comment
`;

const get = (plugin: PluginId) => Actions.call(Host.Config.actions.get, { plugin });

const setFine = (
  settings: { readonly limit: number; readonly greeting: string },
  revision: Effect.Success<ReturnType<typeof get>>["revision"],
) => Actions.call(Host.Config.actions.set, { plugin: fine, settings, revision });

const failure = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, { onSuccess: () => "it succeeded", onFailure: (error) => error.message });

const linesBesides = (text: string, changed: number) =>
  text.split("\n").filter((_, index) => index !== changed);

describe("config_set", () => {
  it.effect(
    "writes settings the plugin's schema accepts, changing only the line of the key it changes",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const before = yield* host.call(get(fine));
        expect(before).toStrictEqual({
          table: { enabled: true, limit: 3, greeting: "Hi" },
          revision: before.revision,
          settings: { limit: 3, greeting: "Hi" },
          restartPending: false,
        });
        const written = yield* host.call(
          Actions.call(Host.Config.actions.set, {
            plugin: fine,
            settings: { limit: 5, greeting: "Hi" },
            revision: before.revision,
          }),
        );
        const text = yield* textAt(`${home}/user/pico.toml`);
        const limitLine = toml.split("\n").indexOf("limit    = 3     # hand aligned");
        expect(linesBesides(text, limitLine)).toStrictEqual(linesBesides(toml, limitLine));
        expect(text.split("\n")[limitLine]).toMatch(/^limit\s+=\s+5\s+# hand aligned$/u);
        const after = yield* host.call(get(fine));
        expect(written).toStrictEqual({ _tag: "Written", revision: after.revision });
        expect(after).toStrictEqual({
          table: { enabled: true, limit: 5, greeting: "Hi" },
          revision: after.revision,
          settings: { limit: 3, greeting: "Hi" },
          restartPending: true,
        });
        expect(after.revision).not.toBe(before.revision);
      }),
  );

  it.effect(
    "rejects settings the plugin's schema rejects, naming the field, and leaves the file as it was",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const { revision } = yield* host.call(get(fine));
        const set = (settings: Readonly<Record<string, string | number | boolean>>) =>
          host.call(
            failure(Actions.call(Host.Config.actions.set, { plugin: fine, settings, revision })),
          );
        expect(yield* set({ limit: "many" })).toBe(
          'test/fine rejects these settings: Expected number\n  at ["limit"]',
        );
        expect(yield* set({ limit: 3, label: "extra" })).toBe(
          'test/fine rejects these settings: Expected no excess property\n  at ["label"]',
        );
        expect(yield* set({ limit: 3, enabled: false })).toBe(
          "test/fine: enabled is not a setting; plugins_enable and plugins_disable turn a plugin on and off",
        );
        expect(
          yield* host.call(
            failure(
              Actions.call(Host.Config.actions.set, {
                plugin: fine,
                settings: { limit: null } as never,
                revision,
              }),
            ),
          ),
        ).toMatch(/^config_set rejects its input: .*\["settings"\]\["limit"\]/su);
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(toml);
      }),
  );

  it.effect("returns a conflict for a revision older than the table, and writes nothing", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml, user: { probe } });
      const host = yield* hosted(home);
      const { revision } = yield* host.call(get(fine));
      const set = (limit: number) =>
        host.call(
          Actions.call(Host.Config.actions.set, {
            plugin: fine,
            settings: { limit },
            revision,
          }),
        );
      const first = yield* set(4);
      const text = yield* textAt(`${home}/user/pico.toml`);
      expect(yield* set(6)).toStrictEqual({ _tag: "Conflict", revision: first.revision });
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(text);
    }),
  );

  it.effect("lands two calls made at once on two plugins, one after the other", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml, user: { probe } });
      const host = yield* hosted(home);
      const [ofFine, ofStrict] = yield* host.call(Effect.all([get(fine), get(strict)]));
      const results = yield* host.call(
        Effect.all(
          [
            Actions.call(Host.Config.actions.set, {
              plugin: fine,
              settings: { limit: 7, greeting: "Hi" },
              revision: ofFine.revision,
            }),
            Actions.call(Host.Config.actions.set, {
              plugin: strict,
              settings: { limit: 2 },
              revision: ofStrict.revision,
            }),
          ],
          { concurrency: 2 },
        ),
      );
      expect(results.map(({ _tag }) => _tag)).toStrictEqual(["Written", "Written"]);
      const [fineNow, strictNow] = yield* host.call(Effect.all([get(fine), get(strict)]));
      expect(fineNow.table).toStrictEqual({ enabled: true, limit: 7, greeting: "Hi" });
      expect(strictNow.table).toStrictEqual({ limit: 2 });
    }),
  );

  it.effect(
    "keeps the date-times and inf it shows as text when they come back unchanged with the table",
    () =>
      Effect.gen(function* () {
        const clockToml = `[plugins."test/clock"]
since = 1979-05-27T07:32:00Z # an offset date-time
at = 1979-05-27 07:32:00 # a local date-time
limit = inf
every = 1
`;
        const home = yield* homeWith({
          toml: clockToml,
          user: { probe, clock: `${roots.settings}/clock` },
        });
        const host = yield* hosted(home);
        const clock = PluginId.make("test/clock");
        const before = yield* host.call(get(clock));
        expect(before.table).toStrictEqual({
          since: "1979-05-27T07:32:00.000Z",
          at: "1979-05-27T07:32:00",
          limit: "inf",
          every: 1,
        });
        expect(before.settings).toStrictEqual(before.table);
        const result = yield* host.call(
          Actions.call(Host.Config.actions.set, {
            plugin: clock,
            settings: {
              since: "1979-05-27T07:32:00.000Z",
              at: "1979-05-27T07:32:00",
              limit: "inf",
              every: 2,
            },
            revision: before.revision,
          }),
        );
        expect(result._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          clockToml.replace("every = 1", "every = 2"),
        );
      }),
  );

  it.effect("fails with the line and column when pico.toml no longer parses, and leaves it", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml, user: { probe } });
      const host = yield* hosted(home);
      const { revision } = yield* host.call(get(fine));
      const broken = `${toml}\n[plugins."test/fine"\n`;
      yield* writeAt(`${home}/user/pico.toml`, broken);
      const message = yield* host.call(
        failure(
          Actions.call(Host.Config.actions.set, {
            plugin: fine,
            settings: { limit: 4 },
            revision,
          }),
        ),
      );
      expect(message).toBe(`${home}/user/pico.toml at line 12, column 21: Expected ']'`);
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(broken);
    }),
  );

  it.effect(
    "fails for an id no plugin has, for a plugin that did not load, and for a plugin of the host",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const host = yield* hosted(home);
        const set = (plugin: string) =>
          host.call(
            Effect.flatMap(get(PluginId.make("pico/config")), ({ revision }) =>
              failure(
                Actions.call(Host.Config.actions.set, {
                  plugin: PluginId.make(plugin),
                  settings: {},
                  revision,
                }),
              ),
            ),
          );
        expect(yield* set("test/broken")).toBe("no plugin the host found has the id test/broken");
        expect(yield* set("test/switch")).toBe(
          `test/switch did not load from ${roots.builtin}/switch, so the host cannot check its settings`,
        );
        expect(yield* set("pico/config")).toBe(
          "pico/config is part of the host: it is always on and takes no settings",
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(toml);
      }),
  );

  it.effect(
    "adds a plugin's table to a pico.toml that writes all of plugins as one inline table",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({
          toml: 'plugins = { "test/quiet" = { enabled = true } } # one line\n',
          user: { probe },
        });
        const host = yield* hosted(home);
        expect(
          (yield* host.call(Actions.call(Host.Plugins.actions.disable, { plugin: fine })))._tag,
        ).toBe("Written");
        const next = yield* booted(home);
        expect(statusOf(next, "test/fine")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
        expect(statusOf(next, "test/quiet")).toStrictEqual({ _tag: "On" });
        expect(next.warnings).toStrictEqual([]);
      }),
  );

  it.effect(
    "keeps the spacing of every line it does not change, where toml-patch would realign a comment",
    () =>
      Effect.gen(function* () {
        const aligned = `[plugins."test/fine"]
limit = 3   # a comment
greeting = "Hi"    # another, further right

[plugins."test/quiet"]
`;
        const home = yield* homeWith({ toml: aligned, user: { probe } });
        const host = yield* hosted(home);
        const quiet = PluginId.make("test/quiet");
        yield* host.call(Actions.call(Host.Plugins.actions.disable, { plugin: quiet }));
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(`${aligned}enabled = false\n`);
      }),
  );
  it.effect(
    "refuses enabled among the settings whatever the plugin's schema accepts, so the plugin stays on",
    () =>
      Effect.gen(function* () {
        const flagsToml = '[plugins."test/flags"]\nverbose = true # say more\n';
        const home = yield* homeWith({
          toml: flagsToml,
          user: { probe, flags: `${roots.settings}/flags` },
        });
        const host = yield* hosted(home);
        const flags = PluginId.make("test/flags");
        const { revision } = yield* host.call(get(flags));
        const set = (settings: Readonly<Record<string, boolean>>) =>
          host.call(Actions.call(Host.Config.actions.set, { plugin: flags, settings, revision }));
        expect(yield* failure(set({ verbose: true, enabled: false }))).toBe(
          "test/flags: enabled is not a setting; plugins_enable and plugins_disable turn a plugin on and off",
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(flagsToml);
        expect(statusOf(yield* booted(home), "test/flags")).toStrictEqual({ _tag: "On" });
        expect((yield* set({ verbose: false }))._tag).toBe("Written");
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
          flagsToml.replace("verbose = true", "verbose = false"),
        );
      }),
  );

  it.effect(
    "refuses a plugin whose value in pico.toml is not a table, so the plugin stays off",
    () =>
      Effect.gen(function* () {
        const valued = `# plugins written as values
[plugins]
"test/fine" = false   # meant: off
`;
        const home = yield* homeWith({ toml: valued, user: { probe } });
        const host = yield* hosted(home);
        const { revision } = yield* host.call(get(fine));
        expect(yield* host.call(failure(setFine({ limit: 4, greeting: "Hi" }, revision)))).toBe(
          "test/fine: pico.toml sets it to false, which is not a table of settings; plugins_enable and plugins_disable write a table in its place, or edit the file by hand",
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(valued);
        expect(statusOf(yield* booted(home), "test/fine")).toMatchObject({
          _tag: "Off",
          reason: { _tag: "BadSettings" },
        });
        yield* host.call(Actions.call(Host.Plugins.actions.disable, { plugin: fine }));
        const now = yield* host.call(get(fine));
        expect((yield* host.call(setFine({ limit: 4, greeting: "Hi" }, now.revision)))._tag).toBe(
          "Written",
        );
        expect(statusOf(yield* booted(home), "test/fine")).toStrictEqual({
          _tag: "Off",
          reason: { _tag: "Disabled", by: "Config" },
        });
      }),
  );

  it.effect("keeps every comment line when it removes a key, and drops only that key's line", () =>
    Effect.gen(function* () {
      const commented = `# pico.toml for a test home

[plugins."test/fine"]
enabled = true   # keep it on
# a personal note about the limit
limit    = 3     # hand aligned
greeting = """
# a heading inside the greeting, not a comment
Hi"""

[plugins."test/quiet"] # a table with only a comment
`;
      const home = yield* homeWith({ toml: commented, user: { probe } });
      const host = yield* hosted(home);
      const { revision } = yield* host.call(get(fine));
      const result = yield* host.call(
        Actions.call(Host.Config.actions.set, {
          plugin: fine,
          settings: { greeting: "Hi" },
          revision,
        }),
      );
      expect(result._tag).toBe("Written");
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(`# pico.toml for a test home

[plugins."test/fine"]
enabled = true   # keep it on
# a personal note about the limit
greeting = """
Hi"""

[plugins."test/quiet"] # a table with only a comment
`);
    }),
  );

  it.effect("keeps the bytes of every other line when it changes the spacing inside a value", () =>
    Effect.gen(function* () {
      const spaced = `[plugins."test/fine"]
limit = 3   # keep this spacing
greeting = "Hi  there"    # another, further right
`;
      const home = yield* homeWith({ toml: spaced, user: { probe } });
      const host = yield* hosted(home);
      const { revision } = yield* host.call(get(fine));
      yield* host.call(setFine({ limit: 3, greeting: "Hi there" }, revision));
      const text = yield* textAt(`${home}/user/pico.toml`);
      expect(linesBesides(text, 2)).toStrictEqual(linesBesides(spaced, 2));
      expect(text.split("\n")[2]).toMatch(/^greeting = "Hi there"\s+# another, further right$/u);
      expect((yield* host.call(get(fine))).table).toStrictEqual({
        limit: 3,
        greeting: "Hi there",
      });
    }),
  );

  it.effect(
    "refuses a write that would remove and add more than 1000 lines, and leaves the file",
    () =>
      Effect.gen(function* () {
        const textsToml =
          '[plugins."test/texts"]\nprompt = "p"\n\n[plugins."test/texts".labels]\nname = "n"\n';
        const home = yield* homeWith({
          toml: textsToml,
          user: { probe, texts: `${roots.settings}/texts` },
        });
        const host = yield* hosted(home);
        const texts = PluginId.make("test/texts");
        const { revision } = yield* host.call(get(texts));
        const keys = (count: number, prefix: string) =>
          Object.fromEntries(
            Array.from({ length: count }, (_, index) => [`${prefix}${index}`, "v"]),
          );
        const set = (above: number, below: number) =>
          Actions.call(Host.Config.actions.set, {
            plugin: texts,
            settings: {
              prompt: "p",
              ...keys(above, "k"),
              labels: { name: "n", ...keys(below, "l") },
            },
            revision,
          });
        expect(yield* host.call(failure(set(501, 500)))).toBe(
          `${home}/user/pico.toml: the host left it as it was, because it would remove and add more than 1000 lines in all; edit the file by hand to make this change`,
        );
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(textsToml);
        expect((yield* host.call(set(500, 499)))._tag).toBe("Written");
      }),
  );
});
