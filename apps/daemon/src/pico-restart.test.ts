import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { connect } from "@pico/protocol";
import { daemonFileOf, homeWith } from "../test/daemon-process.ts";
import type { PluginName } from "../test/plugins.ts";
import { entriesOf, modelCallsIn, scripted, seenIn } from "../test/script-runs.ts";
import { supervisorOn } from "../test/supervisor.ts";

const notesToml = `# pico.toml for the restart test
[plugins."pico/pico"]
enabled = true

[plugins."test/notes"]
greeting = "hi" # the first greeting
`;

const supervisedHome = (toml: string, more: ReadonlyArray<PluginName> = []) =>
  Effect.gen(function* () {
    const home = yield* homeWith(["script", "notes", ...more]);
    yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, toml));
    const supervisor = yield* supervisorOn(home);
    const file = yield* daemonFileOf(home);
    return { home, supervisor, file, client: yield* connect(file) };
  });

const actionResults = (home: string, session: string) =>
  entriesOf(home, session).map(({ kind, data }) => (kind === "action-result" ? data : kind));

const Marks = Schema.Array(Schema.Struct({ label: Schema.String, pid: Schema.Int }));

const daemonLogIn = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/state/supervisor/daemon.log`).text());

const marksIn = (home: string) =>
  Effect.promise(() => Bun.file(`${home}/data/early/marks.json`).json()).pipe(
    Effect.map(Schema.decodeUnknownSync(Marks)),
  );

describe("pico_restart under a supervisor", () => {
  it.live(
    "restarts pico for a model that answers at once: the restart's success is in pico.db, the old daemon makes no further model call, the supervisor launches once, and the run resumes in the new daemon with the settings the model wrote",
    () =>
      Effect.gen(function* () {
        const { home, supervisor, file, client } = yield* supervisedHome(notesToml);
        const session = yield* scripted(client, home, [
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
          [{ action: "pico_restart", input: {} }],
          [{ action: "notes_greeting", input: {} }],
        ]);
        const after = yield* daemonFileOf(home);
        expect(after.pid).not.toBe(file.pid);
        expect(yield* supervisor.status).toMatchObject({ state: "up", launch: 2, pid: after.pid });
        expect((yield* modelCallsIn(home)).map(({ pid, step }) => ({ pid, step }))).toStrictEqual([
          { pid: file.pid, step: 0 },
          { pid: file.pid, step: 1 },
          { pid: file.pid, step: 2 },
          { pid: after.pid, step: 3 },
          { pid: after.pid, step: 4 },
        ]);
        const seen = yield* seenIn(home);
        expect(seen.slice(2)).toStrictEqual([
          {
            call: "s2c0",
            failed: false,
            text: "pico's restart has started. This run continues in the new pico once it is up.",
          },
          { call: "s3c0", failed: false, text: '"hello"' },
        ]);
        expect(actionResults(home, session).slice(6)).toStrictEqual([
          "model-result",
          {
            _tag: "Direct",
            call: "s2c0",
            outcome: { _tag: "Success", output: { launch: 2 } },
          },
          "resume",
          "model-result",
          { _tag: "Direct", call: "s3c0", outcome: { _tag: "Success", output: "hello" } },
          "model-result",
          "run-end",
        ]);
        expect(yield* Effect.promise(() => Bun.file(`${home}/user/pico.toml`).text())).toBe(
          notesToml.replace('greeting = "hi"', 'greeting = "hello"'),
        );
      }),
    90_000,
  );

  it.live(
    "restarts pico once for two pico_restart calls in one reply: the first succeeds, the second never runs in the old daemon and reads as interrupted, and the run resumes in the new daemon",
    () =>
      Effect.gen(function* () {
        const { home, supervisor, file, client } = yield* supervisedHome(notesToml);
        const session = yield* scripted(client, home, [
          [
            { action: "pico_restart", input: {} },
            { action: "pico_restart", input: {} },
          ],
          [{ action: "notes_greeting", input: {} }],
        ]);
        const after = yield* daemonFileOf(home);
        expect(yield* supervisor.status).toMatchObject({ state: "up", launch: 2, pid: after.pid });
        expect((yield* modelCallsIn(home)).map(({ pid, step }) => ({ pid, step }))).toStrictEqual([
          { pid: file.pid, step: 0 },
          { pid: after.pid, step: 1 },
          { pid: after.pid, step: 2 },
        ]);
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          {
            _tag: "Direct",
            call: "s0c0",
            outcome: { _tag: "Success", output: { launch: 2 } },
          },
          "resume",
          {
            _tag: "Direct",
            call: "s0c1",
            outcome: {
              _tag: "Failure",
              code: "interrupted",
              message: "pico restarted while this ran; it may or may not have taken effect",
            },
          },
          "model-result",
          { _tag: "Direct", call: "s1c0", outcome: { _tag: "Success", output: "hi" } },
          "model-result",
          "run-end",
        ]);
      }),
    90_000,
  );

  it.live(
    "starts no action in the old daemon once the supervisor took the restart, also none that another plugin's action.call hook ordered before pico/daemon's calls",
    () =>
      Effect.gen(function* () {
        const { home, supervisor, file, client } = yield* supervisedHome(notesToml, ["early"]);
        const session = yield* scripted(client, home, [
          [
            { action: "pico_restart", input: {} },
            { action: "notes_greeting", input: {} },
          ],
        ]);
        const after = yield* daemonFileOf(home);
        expect(yield* supervisor.status).toMatchObject({ state: "up", launch: 2, pid: after.pid });
        const marks = yield* marksIn(home);
        expect(marks.filter(({ pid }) => pid === file.pid)).toStrictEqual([
          { label: "call pico_restart", pid: file.pid },
          { label: "close", pid: file.pid },
        ]);
        expect(marks).toContainEqual({ label: "call notes_greeting", pid: after.pid });
        expect(yield* daemonLogIn(home)).not.toContain("waiting for the run that asked");
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 2 } } },
          "resume",
          { _tag: "Direct", call: "s0c1", outcome: { _tag: "Success", output: "hi" } },
          "model-result",
          "run-end",
        ]);
      }),
    90_000,
  );

  it.live(
    "keeps holding the old daemon while it shuts down, so an action that another plugin's context.entry hook calls for the restart's result never runs there",
    () =>
      Effect.gen(function* () {
        const { home, supervisor, file, client } = yield* supervisedHome(notesToml, ["early"]);
        const session = yield* scripted(client, home, [
          [{ action: "pico_restart", input: {} }],
          [{ action: "notes_greeting", input: {} }],
        ]);
        const after = yield* daemonFileOf(home);
        expect(yield* supervisor.status).toMatchObject({ state: "up", launch: 2, pid: after.pid });
        const marks = yield* marksIn(home);
        expect(marks.filter(({ pid }) => pid === file.pid)).toStrictEqual([
          { label: "call pico_restart", pid: file.pid },
          { label: "close", pid: file.pid },
        ]);
        expect(marks).toContainEqual({ label: "result s0c0", pid: after.pid });
        expect(yield* daemonLogIn(home)).toContain(
          "waiting for the run that asked for the restart timed out after 5s; closing the host",
        );
        expect((yield* modelCallsIn(home)).map(({ pid }) => pid)).toStrictEqual([
          file.pid,
          after.pid,
          after.pid,
        ]);
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 2 } } },
          "resume",
          "model-result",
          { _tag: "Direct", call: "s1c0", outcome: { _tag: "Success", output: "hi" } },
          "model-result",
          "run-end",
        ]);
      }),
    90_000,
  );

  it.live(
    "refuses pico_restart while pico.toml's plugins key is not a table, and the supervised daemon keeps running",
    () =>
      Effect.gen(function* () {
        const { home, supervisor, file, client } = yield* supervisedHome(notesToml);
        expect(yield* client.Call({ action: "daemon_status", input: {} })).toMatchObject({
          _tag: "Success",
          output: { _tag: "Supervised", status: { state: "up", launch: 1, pid: file.pid } },
        });
        const toml = `${home}/user/pico.toml`;
        yield* Effect.promise(() => Bun.write(toml, "plugins = 3\n"));
        yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toStrictEqual([
          {
            call: "s0c0",
            failed: true,
            text: [
              `failed: pico was not restarted: ${toml}: plugins must be a table of one table per plugin, such as [plugins."pico/guard"], but it is 3`,
              "Fix pico.toml, then restart pico again.",
            ].join("\n"),
          },
        ]);
        expect(yield* supervisor.status).toMatchObject({ state: "up", launch: 1, pid: file.pid });
        expect(yield* client.Call({ action: "plugins_list", input: {} })).toMatchObject({
          _tag: "Success",
        });
      }),
    90_000,
  );
});
