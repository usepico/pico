import * as BunServices from "@effect/platform-bun/BunServices";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as PlatformError from "effect/PlatformError";
import * as Host from "@usepico/host";
import { Plugin } from "@usepico/kernel-api";
import {
  chosenOff,
  counted,
  fixture,
  on,
  plain,
  reportOf,
  requirer,
  statuses,
  tempHome,
  tomlFile,
  writeFile,
  writeToml,
} from "../../test/host.ts";
import { manifest, named, plugin } from "../../test/user-plugins.ts";

const notes = {
  package: "@acme/notes",
  definition: Plugin.define(Plugin.api("acme/notes", {}), { setup: () => Effect.void }),
};
const solo = {
  package: "solo",
  definition: Plugin.define(Plugin.api("acme/solo", {}), { setup: () => Effect.void }),
};
const shy = {
  package: "@acme/shy",
  definition: Plugin.define(Plugin.api("acme/shy", {}), {
    defaultEnabled: false,
    setup: () => Effect.void,
  }),
};
const counter = counted();
const plugins = [counter.plugin, plain, requirer, notes, solo, shy];

const P = plain.package;
const C = counter.plugin.package;

const bytesOf = (text: string) => new TextEncoder().encode(text);

const withFs = <A, E>(effect: Effect.Effect<A, E, FileSystem.FileSystem>) =>
  effect.pipe(Effect.provide(BunServices.layer));

const switchingFor = (
  home: string,
  onFile?: (fs: FileSystem.FileSystem) => FileSystem.FileSystem,
) =>
  Effect.gen(function* () {
    const report = yield* reportOf(home, plugins);
    const fs = yield* FileSystem.FileSystem;
    return yield* Host.switching(home, report).pipe(
      Effect.provideService(FileSystem.FileSystem, onFile === undefined ? fs : onFile(fs)),
    );
  }).pipe(Effect.provide(BunServices.layer));

const readText = (path: string) =>
  withFs(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)));
const readBytes = (path: string) =>
  withFs(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(path)));

const refusal = (effect: Effect.Effect<void, Host.SwitchRefused>) =>
  Effect.match(effect, { onSuccess: () => "switched", onFailure: (error) => error.message });

describe("switching plugins in pico.toml", () => {
  it.effect(
    "writes enabled for several plugins at once, keeps every other byte, and switching them back clears what waits for a restart",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const toml = `# mine\n[plugins."${C}"] # phones\nenabled = true # on for the trip\n\n[plugins."${P}"]\n`;
        yield* writeToml(home, toml);
        const switching = yield* switchingFor(home);
        yield* switching.switch({ [C]: false, [P]: false, "@acme/notes": false });
        expect(yield* readText(tomlFile(home))).toBe(
          `# mine\n[plugins."${C}"] # phones\nenabled = false # on for the trip\n\n[plugins."${P}"]\nenabled = false\n\n[plugins."@acme/notes"]\nenabled = false\n`,
        );
        const waiting = (rows: Host.SwitchRow[]) =>
          rows.filter((row) => row.enabled !== row.enabledAtStart).map((row) => row.package);
        expect(waiting([...(yield* switching.switches)])).toEqual(["@acme/notes", C, P]);
        yield* switching.switch({ [C]: true, [P]: true, "@acme/notes": true });
        expect(waiting([...(yield* switching.switches)])).toEqual([]);
        expect(yield* readText(tomlFile(home))).toBe(
          `# mine\n[plugins."${C}"] # phones\nenabled = true # on for the trip\n\n[plugins."${P}"]\nenabled = true\n\n[plugins."@acme/notes"]\nenabled = true\n`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("turns the plugins off as a choice at the next start, and back on", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      yield* switching.switch({ [P]: false });
      const report = yield* reportOf(home, plugins);
      expect(statuses(report)[P]).toStrictEqual(chosenOff("disabled in pico.toml"));
      expect(report.switches.find((row) => row.package === P)?.enabledAtStart).toBe(false);
      yield* (yield* switchingFor(home)).switch({ [P]: true });
      expect(statuses(yield* reportOf(home, plugins))[P]).toStrictEqual(on);
    }).pipe(Effect.scoped),
  );

  it.effect("creates pico.toml, and the user folder, with mode 0600 when there is none", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      yield* switching.switch({ [P]: false });
      expect(yield* readText(tomlFile(home))).toBe(`[plugins."${P}"]\nenabled = false\n`);
      const mode = yield* withFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(tomlFile(home))),
      );
      expect(mode.mode & 0o777).toBe(0o600);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the mode of an existing pico.toml", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, "");
      yield* withFs(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(tomlFile(home), 0o640)));
      yield* (yield* switchingFor(home)).switch({ [P]: false });
      const info = yield* withFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.stat(tomlFile(home))),
      );
      expect(info.mode & 0o777).toBe(0o640);
    }).pipe(Effect.scoped),
  );

  const writes = [
    {
      case: "a header with spaces, single quotes and a comment, and a quoted key",
      before: `[ plugins . '${P}' ] # c\n"enabled" = true # x\n`,
      changes: { [P]: false },
      after: `[ plugins . '${P}' ] # c\n"enabled" = false # x\n`,
    },
    {
      case: "an indented header without enabled, and a table of another plugin before it",
      before: `[plugins."${C}"]\n  [ plugins."${P}" ]  # t\nother = 1\n`,
      changes: { [P]: false },
      after: `[plugins."${C}"]\n  [ plugins."${P}" ]  # t\nenabled = false\nother = 1\n`,
    },
    {
      case: "a quoted plugins key and a bare key for an unscoped package",
      before: `["plugins".solo]\nenabled = false\n`,
      changes: { solo: true },
      after: `["plugins".solo]\nenabled = true\n`,
    },
    {
      case: "CRLF line endings, also in what it adds",
      before: `# c\r\n[plugins."${P}"]\r\nenabled = true\r\n`,
      changes: { [P]: false, "@acme/notes": true },
      after: `# c\r\n[plugins."${P}"]\r\nenabled = false\r\n\r\n[plugins."@acme/notes"]\r\nenabled = true\r\n`,
    },
    {
      case: "a last line without a newline, which keeps none when it is the line that changes",
      before: `[plugins."${P}"]\nenabled = true`,
      changes: { [P]: false },
      after: `[plugins."${P}"]\nenabled = false`,
    },
    {
      case: "a last line without a newline that a new table follows",
      before: "# c",
      changes: { [P]: false },
      after: `# c\n\n[plugins."${P}"]\nenabled = false\n`,
    },
    {
      case: "a header that is the last line without a newline",
      before: `[plugins."${P}"]`,
      changes: { [P]: false },
      after: `[plugins."${P}"]\nenabled = false`,
    },
    {
      case: "a value that is not a boolean, with a # inside a string before its comment",
      before: `[plugins."${P}"]\nenabled = "yes # no" # keep\n[plugins."${C}"]\nenabled = 1\n`,
      changes: { [P]: false, [C]: true },
      after: `[plugins."${P}"]\nenabled = false # keep\n[plugins."${C}"]\nenabled = true\n`,
    },
    {
      case: "text that looks like a header and an enabled line inside a multi-line string before the table",
      before: `note = """\n[plugins."${P}"]\nenabled = true\n"""\n\n[plugins."${P}"]\nenabled = true\n`,
      changes: { [P]: false },
      after: `note = """\n[plugins."${P}"]\nenabled = true\n"""\n\n[plugins."${P}"]\nenabled = false\n`,
    },
    {
      case: "text that looks like an enabled line inside a multi-line string in the table",
      before: `[plugins."${P}"]\nnote = """\nenabled = true\n"""\n`,
      changes: { [P]: false },
      after: `[plugins."${P}"]\nenabled = false\nnote = """\nenabled = true\n"""\n`,
    },
    {
      case: "text that looks like a header inside a multi-line array, when no table exists yet",
      before: `list = [\n  "a",\n  # [plugins."${P}"]\n]\n`,
      changes: { [P]: false },
      after: `list = [\n  "a",\n  # [plugins."${P}"]\n]\n\n[plugins."${P}"]\nenabled = false\n`,
    },
    {
      case: "a sub-table before the table, and one right after it with an enabled of its own",
      before: `[plugins."${P}".groups]\nenabled = true\n\n[plugins."${P}"]\n[plugins."${P}".other]\nenabled = true\n`,
      changes: { [P]: false },
      after: `[plugins."${P}".groups]\nenabled = true\n\n[plugins."${P}"]\nenabled = false\n[plugins."${P}".other]\nenabled = true\n`,
    },
    {
      case: "dates, nan and nested tables elsewhere in the file",
      before: `when = 1979-05-27T07:32:00Z\nn = nan\n[other.deep]\nx = [1, 2.5, { a = 1979-05-27 }]\n`,
      changes: { [P]: false },
      after: `when = 1979-05-27T07:32:00Z\nn = nan\n[other.deep]\nx = [1, 2.5, { a = 1979-05-27 }]\n\n[plugins."${P}"]\nenabled = false\n`,
    },
    {
      case: "other keys of the table",
      before: `[plugins."${P}"]\nfoo = 1\nenabled = true\nbar = 2\n`,
      changes: { [P]: false },
      after: `[plugins."${P}"]\nfoo = 1\nenabled = false\nbar = 2\n`,
    },
    {
      case: "a call that changes nothing",
      before: `[plugins."${P}"]\nenabled   =   false\n`,
      changes: { [P]: false },
      after: `[plugins."${P}"]\nenabled   =   false\n`,
    },
  ];

  it.effect("writes only the enabled lines of each pico.toml here", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      for (const { case: name, before, changes, after } of writes) {
        yield* writeToml(home, before);
        yield* switching.switch(changes);
        expect({ name, text: yield* readText(tomlFile(home)) }).toStrictEqual({
          name,
          text: after,
        });
      }
    }).pipe(Effect.scoped),
  );

  it.effect("creates no pico.toml for a call that changes nothing", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* (yield* switchingFor(home)).switch({});
      expect(
        yield* withFs(Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(tomlFile(home)))),
      ).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps a UTF-8 byte order mark", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, "");
      yield* withFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.writeFile(
            tomlFile(home),
            new Uint8Array([0xef, 0xbb, 0xbf, ...bytesOf(`[plugins."${P}"]\nenabled = true\n`)]),
          ),
        ),
      );
      yield* (yield* switchingFor(home)).switch({ [P]: false });
      expect([...(yield* readBytes(tomlFile(home)))]).toEqual([
        0xef,
        0xbb,
        0xbf,
        ...bytesOf(`[plugins."${P}"]\nenabled = false\n`),
      ]);
    }).pipe(Effect.scoped),
  );

  const refusals = [
    {
      case: "an enabled set by a dotted key, naming it and leaving the other change out too",
      before: `plugins."${P}".enabled = true\n`,
      changes: { [C]: false, [P]: false },
      message: `cannot change enabled for "${P}"`,
    },
    {
      case: "a plugins table that is an inline table",
      before: `plugins = { "${P}" = { enabled = true } }\n`,
      changes: { [P]: false },
      message: `cannot change enabled for "${P}"`,
    },
    {
      case: "an enabled whose key is spelled with an escape",
      before: `[plugins."${P}"]\n"\\u0065nabled" = true\n`,
      changes: { [P]: false },
      message: `cannot change enabled for "${P}"`,
    },
    {
      case: "an enabled whose value goes over several lines",
      before: `[plugins."${P}"]\nenabled = [\n  true,\n]\n`,
      changes: { [P]: false },
      message: `cannot change enabled for "${P}"`,
    },
    {
      case: "a pico.toml that does not parse",
      before: `[plugins."${P}"\n`,
      changes: { [P]: false },
      message: "failed to parse",
    },
    {
      case: "a plugin's table written as an array table",
      before: `[[plugins."${P}"]]\n`,
      changes: { [P]: false },
      message: "failed to parse",
    },
    {
      case: "a package no plugin has",
      before: "# c\n",
      changes: { [P]: false, "@acme/nothing": false },
      message: 'no plugin has the package "@acme/nothing"',
    },
  ];

  it.effect("refuses each pico.toml here with its reason, and leaves the file as it was", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      for (const { case: name, before, changes, message } of refusals) {
        yield* writeToml(home, before);
        const answer = yield* refusal(switching.switch(changes));
        expect({ name, answer: answer.includes(message) }).toStrictEqual({ name, answer: true });
        expect({ name, text: yield* readText(tomlFile(home)) }).toStrictEqual({
          name,
          text: before,
        });
      }
    }).pipe(Effect.scoped),
  );

  it.effect("refuses a pico.toml that is not UTF-8, naming it, and leaves its bytes", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const before = new Uint8Array([...bytesOf("# caf"), 0xe9, 0x0a]);
      yield* writeToml(home, "");
      yield* withFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFile(tomlFile(home), before)),
      );
      const answer = yield* refusal((yield* switchingFor(home)).switch({ [P]: false }));
      expect(answer).toBe(`${tomlFile(home)} is not valid UTF-8`);
      expect([...(yield* readBytes(tomlFile(home)))]).toEqual([...before]);
    }).pipe(Effect.scoped),
  );

  it.effect("lands both of two calls made at the same time", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, "# c\n");
      const switching = yield* switchingFor(home);
      yield* Effect.all(
        [
          switching.switch({ [P]: false }),
          switching.switch({ [C]: false }),
          switching.switch({ solo: false }),
        ],
        { concurrency: "unbounded" },
      );
      const toml = yield* readText(tomlFile(home));
      expect(toml.match(/enabled = false/gu)).toHaveLength(3);
    }).pipe(Effect.scoped),
  );

  it.effect("reads pico.toml at each call, so an edit since the start is kept", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      yield* writeToml(home, "# added later\n");
      yield* switching.switch({ [P]: false });
      expect(yield* readText(tomlFile(home))).toBe(
        `# added later\n\n[plugins."${P}"]\nenabled = false\n`,
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "changes the target of a symlinked pico.toml and keeps the link, also a dangling one",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        yield* writeFile(`${home}/dotfiles/real.toml`, `[plugins."${P}"]\nenabled = true\n`);
        yield* withFs(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* fs.makeDirectory(`${home}/user`, { recursive: true });
            yield* fs.symlink("../dotfiles/real.toml", tomlFile(home));
          }),
        );
        const switching = yield* switchingFor(home);
        yield* switching.switch({ [P]: false });
        const link = yield* withFs(
          Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readLink(tomlFile(home))),
        );
        expect(link).toBe("../dotfiles/real.toml");
        expect(yield* readText(`${home}/dotfiles/real.toml`)).toBe(
          `[plugins."${P}"]\nenabled = false\n`,
        );

        yield* withFs(
          Effect.gen(function* () {
            const fs = yield* FileSystem.FileSystem;
            yield* fs.remove(tomlFile(home));
            yield* fs.symlink(`${home}/elsewhere/new.toml`, tomlFile(home));
          }),
        );
        yield* switching.switch({ [C]: false });
        expect(yield* readText(`${home}/elsewhere/new.toml`)).toBe(
          `[plugins."${C}"]\nenabled = false\n`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect("answers a failed write with its reason and leaves no temporary file", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      yield* writeToml(home, "# c\n");
      const switching = yield* switchingFor(home, (fs) => ({
        ...fs,
        rename: () =>
          Effect.fail(
            PlatformError.systemError({
              _tag: "PermissionDenied",
              module: "FileSystem",
              method: "rename",
              description: "disk is read-only",
            }),
          ),
      }));
      const answer = yield* refusal(switching.switch({ [P]: false }));
      expect(answer).toContain(`failed to write ${tomlFile(home)}`);
      expect(answer).toContain("disk is read-only");
      const files = yield* withFs(
        Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readDirectory(`${home}/user`)),
      );
      expect(files).toEqual(["pico.toml"]);
      expect(yield* readText(tomlFile(home))).toBe("# c\n");
    }).pipe(Effect.scoped),
  );
});

describe("switches", () => {
  it.effect(
    "name the plugins each one requires, null for what did not load, and the name of one of pico's own that pico.toml turned off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = `${home}/release/quiet`;
        yield* writeFile(
          `${own}/package.json`,
          '{"name": "@usepico/quiet", "exports": {".": "index.ts"}}',
        );
        yield* writeFile(
          `${own}/index.ts`,
          named("pico/quiet").replace(
            'await Bun.write(new URL("./imported", import.meta.url), "");\n',
            "",
          ),
        );
        yield* writeToml(home, `[plugins."@usepico/quiet"]\nenabled = false\n`);
        const report = yield* reportOf(home, plugins, { quiet: own });
        const switching = yield* Host.switching(home, report).pipe(
          Effect.provide(BunServices.layer),
        );
        expect(yield* switching.switches).toStrictEqual([
          {
            package: "@acme/notes",
            name: "acme/notes",
            requires: [],
            enabled: true,
            enabledAtStart: true,
          },
          {
            package: "@acme/shy",
            name: "acme/shy",
            requires: [],
            enabled: false,
            enabledAtStart: false,
          },
          {
            package: "@usepico/quiet",
            name: "pico/quiet",
            requires: undefined,
            enabled: false,
            enabledAtStart: false,
          },
          { package: C, name: "test/counted", requires: [], enabled: true, enabledAtStart: true },
          { package: P, name: "test/plain", requires: [], enabled: true, enabledAtStart: true },
          {
            package: requirer.package,
            name: "test/requirer",
            requires: ["test/counted"],
            enabled: true,
            enabledAtStart: true,
          },
          { package: "solo", name: "acme/solo", requires: [], enabled: true, enabledAtStart: true },
        ]);
        expect(report.plugins.find((row) => row.package === "@usepico/quiet")?.name).toBe(
          "pico/quiet",
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answer one row for a package that a user's folder and pico's own plugin share, the loaded one",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const own = `${home}/release/quiet`;
        yield* writeFile(
          `${own}/package.json`,
          '{"name": "@usepico/quiet", "exports": {".": "index.ts"}}',
        );
        yield* writeFile(
          `${own}/index.ts`,
          named("pico/quiet").replace(
            'await Bun.write(new URL("./imported", import.meta.url), "");\n',
            "",
          ),
        );
        yield* plugin(home, "impostor", {
          "package.json": manifest("@usepico/quiet"),
          "index.ts": named("acme/impostor"),
        });
        const report = yield* reportOf(home, [], { quiet: own });
        expect(report.switches).toStrictEqual([
          {
            package: "@usepico/quiet",
            name: "pico/quiet",
            requires: [],
            defaultEnabled: true,
            enabledAtStart: true,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "count a plugin that is off by default as off until pico.toml enables it, and a bad enabled as off",
    () =>
      Effect.gen(function* () {
        const home = yield* tempHome;
        const switching = yield* switchingFor(home);
        const enabled = () =>
          Effect.map(switching.switches, (rows) =>
            Object.fromEntries(rows.map((row) => [row.package, row.enabled])),
          );
        expect((yield* enabled())["@acme/shy"]).toBe(false);
        yield* writeToml(
          home,
          `[plugins."@acme/shy"]\nenabled = true\n[plugins."${P}"]\nenabled = "yes"\n`,
        );
        expect(yield* enabled()).toMatchObject({ "@acme/shy": true, [P]: false });
      }).pipe(Effect.scoped),
  );

  it.effect("fail with BadConfig when pico.toml does not parse now", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const switching = yield* switchingFor(home);
      yield* writeToml(home, "[");
      const error = yield* Effect.flip(switching.switches);
      expect(error._tag).toBe("BadConfig");
    }).pipe(Effect.scoped),
  );

  it.effect("tell a plugin that was off at the start for a problem from a choice", () =>
    Effect.gen(function* () {
      const home = yield* tempHome;
      const report = yield* reportOf(home, [], { boom: fixture("plugin-boom") });
      expect(report.switches).toStrictEqual([
        {
          package: "@acme/plugin-boom",
          name: undefined,
          requires: undefined,
          defaultEnabled: true,
          enabledAtStart: true,
        },
      ]);
    }).pipe(Effect.scoped),
  );
});
