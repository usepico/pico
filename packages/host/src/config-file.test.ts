import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type ActionFailed, Actions, PluginId } from "@pico/plugin-api";
import { Config, Plugins } from "@pico/host/api";
import { definitions, homeWith } from "../test/boot.ts";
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

const toml = `# pico.toml for a test home
# a second header line

# fine: the plugin under test
[plugins."test/fine"]
enabled = true   # keep it on
limit    = 3     # hand aligned
greeting = "Hi"

[plugins."test/quiet"] # a table with only a comment
`;

const get = (plugin: PluginId) => Actions.call(Config.actions.get, { plugin });

const setFine = (
  settings: { readonly limit: number; readonly greeting: string },
  revision: Effect.Success<ReturnType<typeof get>>["revision"],
) => Actions.call(Config.actions.set, { plugin: fine, settings, revision });

const failure = <A, R>(effect: Effect.Effect<A, ActionFailed, R>) =>
  Effect.match(effect, { onSuccess: () => "it succeeded", onFailure: (error) => error.message });

describe("config_set", () => {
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
          Actions.call(Config.actions.set, {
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

  it.effect("creates user/ and pico.toml readable only by the user when the home has none", () =>
    Effect.gen(function* () {
      const home = yield* homeWith();
      const host = yield* hosted(home, { builtins: [definitions.probe] });
      const result = yield* host.call(
        Actions.call(Plugins.actions.disable, { plugin: PluginId.make("test/probe") }),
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
            Actions.call(Config.actions.set, {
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
        failure(Actions.call(Plugins.actions.disable, { plugin: fine })),
      );
      expect(message).toBe(
        `nothing was written to ${home}/user/pico.toml: it links to ${missing}, which does not exist; the host left the link as it was`,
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

  it.effect(
    "returns a conflict when a file or a link to one appears at an absent pico.toml just after the write reads it, and keeps it",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith({ user: { probe } });
        const file = `${home}/user/pico.toml`;
        const dotfile = `${home}/dotfiles/pico.toml`;
        const theirs = '[plugins."test/fine"]\nlimit = 9 # theirs\n';
        const other = interloper();
        const host = yield* hosted(home, { fileSystem: other.layer });
        const { revision } = yield* host.call(get(fine));
        yield* other.afterNextMiss(file, () => writeAt(file, theirs));
        const raced = yield* host.call(setFine({ limit: 4, greeting: "Hi" }, revision));
        const now = yield* host.call(get(fine));
        expect(now.table).toStrictEqual({ limit: 9 });
        expect(raced).toStrictEqual({ _tag: "Conflict", revision: now.revision });
        expect(yield* textAt(file)).toBe(theirs);
        yield* removeAt(file);
        yield* dirAt(`${home}/dotfiles`);
        yield* writeAt(dotfile, theirs);
        yield* other.afterNextMiss(file, () => linkAt(dotfile, file));
        expect(yield* host.call(setFine({ limit: 4, greeting: "Hi" }, revision))).toStrictEqual({
          _tag: "Conflict",
          revision: now.revision,
        });
        expect(yield* kindAt(file)).toBe("SymbolicLink");
        expect(yield* textAt(dotfile)).toBe(theirs);
        expect(yield* namesIn(`${home}/user`)).toStrictEqual(["pico.toml", "plugins"]);
        expect(yield* namesIn(`${home}/dotfiles`)).toStrictEqual(["pico.toml"]);
      }),
  );
});
