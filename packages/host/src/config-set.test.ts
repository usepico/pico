import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionFailed, Actions, PluginId } from "@pico/plugin-api";
import * as Host from "@pico/host";
import { booted, homeWith, roots, statusOf } from "../test/boot.ts";
import {
  chmodAt,
  dirAt,
  interloper,
  kindAt,
  linkAt,
  modeAt,
  namesIn,
  removeAt,
  textAt,
  writeAt,
} from "../test/files.ts";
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

  it.effect(
    "returns a conflict when another writer changes the file after this call read it, and keeps that writer's text",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        const theirs = toml.replace('greeting = "Hi"', 'greeting = "Hey"');
        yield* other.afterNextRead(`${home}/user/pico.toml`, theirs);
        const result = yield* host.call(
          Actions.call(Host.Config.actions.set, {
            plugin: fine,
            settings: { limit: 4, greeting: "Hi" },
            revision,
          }),
        );
        const now = yield* host.call(get(fine));
        expect(now.table).toStrictEqual({ enabled: true, limit: 3, greeting: "Hey" });
        expect(result).toStrictEqual({ _tag: "Conflict", revision: now.revision });
        expect(yield* textAt(`${home}/user/pico.toml`)).toBe(theirs);
        expect(yield* namesIn(`${home}/user`)).toStrictEqual(["pico.toml", "plugins"]);
      }),
  );

  it.effect(
    "returns a conflict for a hand edit made while the write resolves pico.toml before it renames",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ toml, user: { probe } });
        const file = `${home}/user/pico.toml`;
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        const theirs = `${toml}# a note added by hand\n`;
        yield* other.afterNextCreateIn(`${home}/user`, () => other.afterNextResolve(file, theirs));
        const result = yield* host.call(setFine({ limit: 4, greeting: "Hi" }, revision));
        expect(result).toStrictEqual({ _tag: "Conflict", revision });
        expect(yield* textAt(file)).toBe(theirs);
        expect(yield* namesIn(`${home}/user`)).toStrictEqual(["pico.toml", "plugins"]);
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

  it.effect("creates user/ and pico.toml readable only by the user when the home has none", () =>
    Effect.gen(function* () {
      const home = yield* homeWith();
      const host = yield* hosted(home, { builtins: roots.probes });
      const result = yield* host.call(
        Actions.call(Host.Plugins.actions.disable, { plugin: PluginId.make("test/probe") }),
      );
      expect(result._tag).toBe("Written");
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(
        '[plugins."test/probe"]\nenabled = false\n',
      );
      expect(yield* modeAt(`${home}/user/pico.toml`)).toBe(0o600);
    }),
  );

  it.effect(
    "writes through a symlinked pico.toml to its target, keeping the link and the target's mode",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        const target = `${home}/dotfiles/pico.toml`;
        yield* dirAt(`${home}/dotfiles`);
        yield* writeAt(target, toml);
        yield* chmodAt(target, 0o640);
        yield* linkAt(target, `${home}/user/pico.toml`);
        const host = yield* hosted(home);
        const { revision } = yield* host.call(get(fine));
        yield* chmodAt(`${home}/user`, 0o555);
        const result = yield* host
          .call(
            Actions.call(Host.Config.actions.set, {
              plugin: fine,
              settings: { limit: 8, greeting: "Hi" },
              revision,
            }),
          )
          .pipe(Effect.ensuring(Effect.orDie(chmodAt(`${home}/user`, 0o755))));
        expect(result._tag).toBe("Written");
        expect(yield* kindAt(`${home}/user/pico.toml`)).toBe("SymbolicLink");
        expect(yield* textAt(target)).toContain("limit    = 8");
        expect(yield* modeAt(target)).toBe(0o640);
        expect(yield* namesIn(`${home}/dotfiles`)).toStrictEqual(["pico.toml"]);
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

  it.effect("never writes through a file beside pico.toml that the write did not create", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ toml, user: { probe } });
      const notes = `${home}/notes.txt`;
      yield* writeAt(notes, "my notes\n");
      yield* linkAt(notes, `${home}/user/pico.toml.tmp`);
      const other = interloper();
      const host = yield* hosted(home, { fileSystem: other.layer });
      const first = yield* host.call(
        Effect.flatMap(get(fine), ({ revision }) =>
          setFine({ limit: 4, greeting: "Hi" }, revision),
        ),
      );
      expect(first._tag).toBe("Written");
      expect(yield* textAt(notes)).toBe("my notes\n");
      expect(yield* kindAt(`${home}/user/pico.toml.tmp`)).toBe("SymbolicLink");
      const written = yield* textAt(`${home}/user/pico.toml`);
      const taken: Array<string> = [];
      yield* other.beforeNextCreateIn(`${home}/user`, (path) => {
        taken.push(path);
        return linkAt(notes, path);
      });
      const second = yield* host.call(
        failure(setFine({ limit: 5, greeting: "Hi" }, first.revision)),
      );
      expect(second).toContain("AlreadyExists");
      expect(yield* textAt(notes)).toBe("my notes\n");
      expect(taken).toHaveLength(1);
      expect(yield* kindAt(taken[0] ?? "")).toBe("SymbolicLink");
      expect(yield* textAt(`${home}/user/pico.toml`)).toBe(written);
    }),
  );

  it.effect(
    "returns a conflict when pico.toml links to another file before the write renames, and changes neither file",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        const [first, second] = [`${home}/dotfiles/a.toml`, `${home}/dotfiles/b.toml`];
        yield* dirAt(`${home}/dotfiles`);
        yield* writeAt(first, toml);
        yield* writeAt(second, toml);
        yield* linkAt(first, `${home}/user/pico.toml`);
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        yield* other.afterNextCreateIn(`${home}/dotfiles`, () =>
          Effect.andThen(
            removeAt(`${home}/user/pico.toml`),
            linkAt(second, `${home}/user/pico.toml`),
          ),
        );
        const result = yield* host.call(setFine({ limit: 4, greeting: "Hi" }, revision));
        expect(result).toStrictEqual({ _tag: "Conflict", revision });
        expect(yield* textAt(first)).toBe(toml);
        expect(yield* textAt(second)).toBe(toml);
        expect(yield* namesIn(`${home}/dotfiles`)).toStrictEqual(["a.toml", "b.toml"]);
      }),
  );

  it.effect("fails and keeps the link when pico.toml links to a file that does not exist", () =>
    Effect.gen(function* () {
      const home = yield* homeWith({ user: { probe } });
      const missing = `${home}/dotfiles/pico.toml`;
      yield* linkAt(missing, `${home}/user/pico.toml`);
      const host = yield* hosted(home);
      const message = yield* host.call(
        failure(Actions.call(Host.Plugins.actions.disable, { plugin: fine })),
      );
      expect(message).toBe(
        `${home}/user/pico.toml links to ${missing}, which does not exist, so the host left the link as it was`,
      );
      expect(yield* kindAt(`${home}/user/pico.toml`)).toBe("SymbolicLink");
      expect(yield* namesIn(`${home}/user`)).toStrictEqual(["pico.toml", "plugins"]);
    }),
  );

  it.effect(
    "returns a conflict and keeps the link when a link to a missing file appears at an absent pico.toml before the write renames",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        const missing = `${home}/dotfiles/pico.toml`;
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        yield* other.afterNextCreateIn(`${home}/user`, () =>
          linkAt(missing, `${home}/user/pico.toml`),
        );
        const result = yield* host.call(setFine({ limit: 4, greeting: "Hi" }, revision));
        expect(result).toStrictEqual({ _tag: "Conflict", revision });
        expect(yield* kindAt(`${home}/user/pico.toml`)).toBe("SymbolicLink");
        expect(yield* namesIn(`${home}/user`)).toStrictEqual(["pico.toml", "plugins"]);
        expect(yield* namesIn(home)).not.toContain("dotfiles");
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
