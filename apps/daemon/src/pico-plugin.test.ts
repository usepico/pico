import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { connect } from "@pico/protocol";
import { daemonFileOf, homeWith, platform, spawned } from "../test/daemon-process.ts";
import type { PluginName } from "../test/plugins.ts";
import {
  entriesOf,
  everyRowOf,
  jsonOf,
  offeredIn,
  revisionIn,
  scripted,
  seenIn,
} from "../test/script-runs.ts";

const picoOn = '[plugins."pico/pico"]\nenabled = true\n';

const notesToml = `# pico.toml for the notes test
${picoOn}
[plugins."test/notes"]
# what the notes plugin says first
greeting = "hi" # short on purpose
`;

const daemonOn = (plugins: ReadonlyArray<PluginName>, toml: string) =>
  Effect.gen(function* () {
    const home = yield* homeWith(plugins);
    yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, toml));
    const daemon = yield* spawned("main", ["--home", home]);
    yield* daemon.ready;
    const client = yield* connect(yield* daemonFileOf(home));
    return { home, daemon, client };
  });

const tomlOf = (home: string) => Effect.promise(() => Bun.file(`${home}/user/pico.toml`).text());

const picoNames = [
  "pico_config-get",
  "pico_config-set",
  "pico_plugins-disable",
  "pico_plugins-enable",
  "pico_plugins-list",
  "pico_restart",
];

describe("pico/pico", () => {
  it.live(
    "is off by default, so a model is offered no pico_* action; once pico.toml turns it on, a model is offered each pico_* action as deferred, and never a daemon_* action",
    () =>
      Effect.gen(function* () {
        const off = yield* daemonOn(["script"], "");
        yield* scripted(off.client, off.home, [[]]);
        const offeredOff = yield* offeredIn(off.home);
        expect(offeredOff.filter(({ name }) => /^(pico|daemon)_/u.test(name))).toStrictEqual([]);

        const on = yield* daemonOn(["script"], picoOn);
        yield* scripted(on.client, on.home, [[]]);
        const offeredOn = yield* offeredIn(on.home);
        expect(
          offeredOn
            .filter(({ name }) => /^(pico|daemon)_/u.test(name))
            .map(({ name, expose }) => ({ name, expose })),
        ).toStrictEqual(picoNames.map((name) => ({ name, expose: "deferred" })));
      }),
    60_000,
  );

  it.live(
    "lists plugins, reads a plugin's table, and writes its settings into pico.toml with the comments kept, to take effect after a restart",
    () =>
      Effect.gen(function* () {
        const { home, client } = yield* daemonOn(["script", "notes"], notesToml);
        yield* scripted(client, home, [
          [{ action: "pico_plugins-list", input: {} }],
          [{ action: "pico_config-get", input: { plugin: "test/notes" } }],
          [
            {
              action: "pico_config-set",
              input: {
                plugin: "test/notes",
                settings: { greeting: "hello" },
                revision: "$revision",
              },
            },
          ],
          [{ action: "notes_greeting", input: {} }],
        ]);
        const [listed, read, written, greeting] = yield* seenIn(home);
        expect(jsonOf(listed?.text)).toMatchObject({
          plugins: expect.arrayContaining([
            { _tag: "Builtin", id: "pico/pico", status: { _tag: "On" } },
            {
              _tag: "Directory",
              dir: `${home}/user/plugins/notes`,
              id: "test/notes",
              status: { _tag: "On" },
            },
          ]),
          restartPending: false,
        });
        const table = jsonOf(read?.text);
        expect(table).toMatchObject({
          table: { greeting: "hi" },
          settings: { greeting: "hi" },
          restartPending: false,
        });
        const after = yield* client.Call({
          action: "config_get",
          input: { plugin: "test/notes" },
        });
        expect(after).toMatchObject({
          _tag: "Success",
          output: {
            table: { greeting: "hello" },
            settings: { greeting: "hi" },
            restartPending: true,
          },
        });
        const revision = after._tag === "Success" ? revisionIn(after.output) : "";
        expect(written).toStrictEqual({
          call: "s2c0",
          failed: false,
          text: `pico.toml now holds the new settings of test/notes. They take effect after pico_restart. The table's revision is now ${revision}.`,
        });
        expect(greeting).toMatchObject({ failed: false, text: '"hi"' });
        expect(yield* tomlOf(home)).toBe(`# pico.toml for the notes test
${picoOn}
[plugins."test/notes"]
# what the notes plugin says first
greeting = "hello" # short on purpose
`);
      }),
    60_000,
  );

  it.live(
    "refuses every write to pico/pico's own table before host runs, and enabled as a setting, and writes another plugin's table",
    () =>
      Effect.gen(function* () {
        const { home, client } = yield* daemonOn(["script", "notes", "recorder"], notesToml);
        const refused =
          "failed: nothing was written to pico.toml: pico/pico gives you these actions, so only the user changes its table; ask the user to make this change";
        yield* scripted(client, home, [
          [{ action: "pico_config-get", input: { plugin: "pico/pico" } }],
          [
            {
              action: "pico_config-set",
              input: { plugin: "pico/pico", settings: {}, revision: "$revision" },
            },
            { action: "pico_plugins-disable", input: { plugin: "pico/pico" } },
            { action: "pico_plugins-enable", input: { plugin: "pico/pico" } },
            {
              action: "pico_config-set",
              input: {
                plugin: "test/notes",
                settings: { greeting: "hi", enabled: false },
                revision: "$revision",
              },
            },
            { action: "pico_plugins-disable", input: { plugin: "test/notes" } },
          ],
        ]);
        const [, ...writes] = yield* seenIn(home);
        expect(
          writes.map(({ failed, text }) => ({
            failed,
            text: text.replace(/[0-9a-f]{16}/gu, "<r>"),
          })),
        ).toStrictEqual([
          { failed: true, text: refused },
          { failed: true, text: refused },
          { failed: true, text: refused },
          {
            failed: true,
            text: "failed: nothing was written to pico.toml: enabled is not a setting; turn test/notes on or off with pico_plugins-enable or pico_plugins-disable",
          },
          {
            failed: false,
            text: "pico.toml now turns off test/notes. It stops after pico_restart. The table's revision is now <r>.",
          },
        ]);
        expect(yield* tomlOf(home)).toBe(`${notesToml}enabled = false\n`);
        expect(
          yield* Effect.promise(() => Bun.file(`${home}/data/recorder/calls.json`).json()),
        ).toStrictEqual([{ action: "plugins_disable", input: { plugin: "test/notes" } }]);
      }),
    60_000,
  );

  it.live(
    "fails a write whose revision is stale with the table's revision now, and writes nothing",
    () =>
      Effect.gen(function* () {
        const { home, client } = yield* daemonOn(["script", "notes"], notesToml);
        yield* scripted(client, home, [
          [{ action: "pico_config-get", input: { plugin: "test/notes" } }],
          [{ action: "pico_plugins-disable", input: { plugin: "test/notes" } }],
          [
            {
              action: "pico_config-set",
              input: {
                plugin: "test/notes",
                settings: { greeting: "hello" },
                revision: "$revision",
              },
            },
          ],
        ]);
        const [read, disabled, stale] = yield* seenIn(home);
        const before = revisionIn(jsonOf(read?.text));
        const now = /revision is now (\S+)\.$/u.exec(disabled?.text ?? "")?.[1];
        expect(stale).toStrictEqual({
          call: "s2c0",
          failed: true,
          text: `failed: nothing was written to pico.toml: test/notes's table changed since you read it (its revision is now ${now}, not ${before}); read it again with pico_config-get, then retry`,
        });
        expect(yield* tomlOf(home)).toContain('greeting = "hi"');
      }),
    60_000,
  );

  it.live(
    "fails a write during which pico.toml changed elsewhere as one to call again, since the table's revision did not change",
    () =>
      Effect.gen(function* () {
        const toml = `${picoOn}\n[plugins."test/editor"]\ngreeting = "hi"\n`;
        const { home, client } = yield* daemonOn(["script", "editor"], toml);
        yield* scripted(client, home, [
          [{ action: "pico_config-get", input: { plugin: "test/editor" } }],
          [
            {
              action: "pico_config-set",
              input: {
                plugin: "test/editor",
                settings: { greeting: "edited meanwhile" },
                revision: "$revision",
              },
            },
          ],
        ]);
        const [read, written] = yield* seenIn(home);
        const revision = revisionIn(jsonOf(read?.text));
        expect(written).toStrictEqual({
          call: "s1c0",
          failed: true,
          text: `failed: nothing was written to pico.toml: the file changed while this call wrote it, and test/editor's table is now at revision ${revision}; call pico_config-set again`,
        });
        expect(yield* tomlOf(home)).toBe(`${toml}# a note added by hand\n`);
      }),
    60_000,
  );

  it.live(
    "passes on host's refusal to write settings over a plugin entry that is not a table, naming no action the model lacks",
    () =>
      Effect.gen(function* () {
        const valued = `${picoOn}\n[plugins]\n"test/notes" = false # meant: off\n`;
        const { home, client } = yield* daemonOn(["script", "notes"], valued);
        yield* scripted(client, home, [
          [{ action: "pico_config-get", input: { plugin: "test/notes" } }],
          [
            {
              action: "pico_config-set",
              input: {
                plugin: "test/notes",
                settings: { greeting: "hello" },
                revision: "$revision",
              },
            },
          ],
        ]);
        const [, refused] = yield* seenIn(home);
        expect(refused).toStrictEqual({
          call: "s1c0",
          failed: true,
          text: "failed: test/notes: pico.toml sets it to false, which is not a table of settings; turn the plugin on or off to put a table in its place, or edit the file by hand",
        });
        expect(yield* tomlOf(home)).toBe(valued);
      }),
    60_000,
  );

  it.live(
    "keeps the model as the root of the config_set it makes through pico/pico, so a rule on config_set for models blocks it",
    () =>
      Effect.gen(function* () {
        const { home, client } = yield* daemonOn(["script", "notes", "guard"], notesToml);
        yield* scripted(client, home, [
          [{ action: "pico_config-get", input: { plugin: "test/notes" } }],
          [
            {
              action: "pico_config-set",
              input: {
                plugin: "test/notes",
                settings: { greeting: "hello" },
                revision: "$revision",
              },
            },
          ],
        ]);
        const [, blocked] = yield* seenIn(home);
        expect(blocked).toStrictEqual({
          call: "s1c0",
          failed: true,
          text: "failed: test/guard keeps config_set from models",
        });
        expect(yield* tomlOf(home)).toBe(notesToml);
        expect(
          yield* client.Call({
            action: "config_set",
            input: {
              plugin: "test/notes",
              settings: { greeting: "hello" },
              revision: revisionIn(jsonOf((yield* seenIn(home))[0]?.text)),
            },
          }),
        ).toMatchObject({ _tag: "Success", output: { _tag: "Written" } });
      }),
    60_000,
  );

  it.live(
    "refuses pico_restart while pico.toml holds what boot refuses or cannot be read, with the line when there is one, and the daemon keeps running",
    () =>
      Effect.gen(function* () {
        const { home, daemon, client } = yield* daemonOn(["script"], picoOn);
        const file = `${home}/user/pico.toml`;
        yield* Effect.promise(() => Bun.write(file, `${picoOn}greeting = = "hi"\n`));
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: [
              `failed: pico was not restarted: ${file} at line 3, column 13: Invalid value '='`,
              '  3 | greeting = = "hi"',
              "Fix pico.toml, then restart pico again.",
            ].join("\n"),
          },
        ]);

        yield* Effect.promise(() => Bun.write(file, `plugins = 3\n`));
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: [
              `failed: pico was not restarted: ${file}: plugins must be a table of one table per plugin, such as [plugins."pico/guard"], but it is 3`,
              "Fix pico.toml, then restart pico again.",
            ].join("\n"),
          },
        ]);

        yield* FileSystem.FileSystem.use((fs) =>
          Effect.andThen(fs.remove(file), fs.makeDirectory(file)),
        ).pipe(Effect.provide(platform));
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: [
              `failed: pico was not restarted: cannot read ${file}: BadResource: FileSystem.readFile (${file})`,
              "Fix pico.toml, then restart pico again.",
            ].join("\n"),
          },
        ]);
        expect(yield* daemon.running).toBe(true);
        expect((yield* daemonFileOf(home)).pid).toBe(daemon.pid);
        expect(yield* client.Call({ action: "plugins_list", input: {} })).toMatchObject({
          _tag: "Success",
        });
      }),
    60_000,
  );

  it.live(
    "refuses pico_restart with the reason when no supervisor answers or the supervisor is stopping, and the daemon keeps running",
    () =>
      Effect.gen(function* () {
        const { home, daemon, client } = yield* daemonOn(["script"], picoOn);
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: `failed: pico was not restarted: no supervisor answers on ${home}: there is no ${home}/state/supervisor/control.json. pico restarts itself only through a supervisor that answers; ask the user to restart pico.`,
          },
        ]);
        expect(yield* client.Call({ action: "daemon_status", input: {} })).toStrictEqual({
          _tag: "Success",
          output: {
            _tag: "Unsupervised",
            reason: "NoAnswer",
            message: `no supervisor answers on ${home}: there is no ${home}/state/supervisor/control.json`,
          },
        });

        const stopping = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: () =>
                Response.json(
                  { error: "the supervisor is stopping", reason: "stopping" },
                  { status: 503 },
                ),
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        yield* Effect.promise(() =>
          Bun.write(
            `${home}/state/supervisor/control.json`,
            `{"port":${stopping.port},"token":"a-test-token","pid":4242}`,
          ),
        );
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        const why = `no supervisor answers on ${home}: the program on port ${stopping.port} answered 503: the supervisor is stopping`;
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: `failed: pico was not restarted: its supervisor on ${home} is stopping, which shuts pico down. pico applies pico.toml when it next starts, and this run continues then.`,
          },
        ]);
        expect(yield* client.Call({ action: "daemon_status", input: {} })).toStrictEqual({
          _tag: "Success",
          output: { _tag: "Unsupervised", reason: "Stopping", message: why },
        });
        expect(yield* daemon.running).toBe(true);
        const session = yield* scripted(client, home, [[]]);
        expect(entriesOf(home, session).at(-1)).toMatchObject({
          kind: "run-end",
          data: { _tag: "Done" },
        });
      }),
    60_000,
  );

  it.live(
    "keeps the supervisor's token out of the model's failure and out of pico.db when the program on the control port echoes it back",
    () =>
      Effect.gen(function* () {
        const { home, client } = yield* daemonOn(["script"], picoOn);
        const token = "synthetic-token-5e1b";
        const answer = { status: 500, reason: {} };
        const echoing = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.serve({
              port: 0,
              hostname: "127.0.0.1",
              fetch: (request) =>
                Response.json(
                  { error: `rejected ${request.headers.get("authorization")}`, ...answer.reason },
                  { status: answer.status },
                ),
            }),
          ),
          (server) => Effect.promise(() => server.stop(true)),
        );
        yield* Effect.promise(() =>
          Bun.write(
            `${home}/state/supervisor/control.json`,
            `{"port":${echoing.port},"token":"${token}","pid":4242}`,
          ),
        );
        const first = yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: `failed: pico was not restarted: no supervisor answers on ${home}: the program on port ${echoing.port} answered 500. pico restarts itself only through a supervisor that answers; ask the user to restart pico.`,
          },
        ]);
        answer.status = 503;
        answer.reason = { reason: "stopping" };
        const second = yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: `failed: pico was not restarted: its supervisor on ${home} is stopping, which shuts pico down. pico applies pico.toml when it next starts, and this run continues then.`,
          },
        ]);
        const rows = everyRowOf(home);
        expect(rows.filter((row) => row.includes(first) || row.includes(second))).not.toStrictEqual(
          [],
        );
        expect(rows.filter((row) => row.includes(token))).toStrictEqual([]);
      }),
    60_000,
  );
});
