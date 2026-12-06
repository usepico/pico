import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import { connect } from "@pico/protocol";
import { daemonFileOf, exists, homeWith, spawned, until } from "../test/daemon-process.ts";
import {
  entriesOf,
  modelCallsIn,
  runEnded,
  scripted,
  scriptStarted,
  seenIn,
} from "../test/script-runs.ts";

const picoOn = '[plugins."pico/pico"]\nenabled = true\n';

const actionResults = (home: string, session: string) =>
  entriesOf(home, session).map(({ kind, data }) => (kind === "action-result" ? data : kind));

const fakeSupervisor = (home: string, answer: () => Promise<Response>) =>
  Effect.gen(function* () {
    const server = yield* Effect.acquireRelease(
      Effect.sync(() => Bun.serve({ port: 0, hostname: "127.0.0.1", fetch: answer })),
      (running) => Effect.promise(() => running.stop(true)),
    );
    yield* Effect.promise(() =>
      Bun.write(
        `${home}/state/supervisor/control.json`,
        `{"port":${server.port},"token":"a-test-token","pid":4242}`,
      ),
    );
  });

const daemonOn = (home: string) =>
  Effect.gen(function* () {
    const daemon = yield* spawned("main", ["--home", home]);
    yield* daemon.ready;
    return { daemon, client: yield* connect(yield* daemonFileOf(home)) };
  });

describe("the hold after a restart the supervisor took", () => {
  it.live(
    "lets the run go on in the same daemon after 5 seconds, with no hook failure, when the supervisor answers the restart but never stops the daemon",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["script"]);
        yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, picoOn));
        yield* fakeSupervisor(home, async () => Response.json({ launch: 7 }, { status: 202 }));
        const { daemon, client } = yield* daemonOn(home);
        const session = yield* scripted(client, home, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* seenIn(home)).toMatchObject([{ call: "s0c0", failed: false }]);
        const [asked, after] = yield* modelCallsIn(home);
        expect([asked?.pid, after?.pid]).toStrictEqual([daemon.pid, daemon.pid]);
        expect((after?.at ?? 0) - (asked?.at ?? 0)).toBeGreaterThanOrEqual(5_000);
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 7 } } },
          "model-result",
          "run-end",
        ]);
        expect(yield* daemon.running).toBe(true);
        expect(daemon.stderr()).not.toContain("hook of pico/daemon failed");
      }),
    60_000,
  );

  it.live(
    "lets a client's call through while it holds the runs, so the user can stop the run that asked for the restart before the daemon stops",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["script", "stopper"]);
        yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, picoOn));
        yield* fakeSupervisor(home, async () => Response.json({ launch: 7 }, { status: 202 }));
        const { client } = yield* daemonOn(home);
        const session = yield* scriptStarted(client, [[{ action: "pico_restart", input: {} }]]);
        yield* until(
          Effect.sync(() => entriesOf(home, session).some(({ kind }) => kind === "action-result")),
          "the restart's result",
        );
        const asked = yield* Clock.currentTimeMillis;
        expect(yield* client.Call({ action: "stopper_stop", input: { session } })).toStrictEqual({
          _tag: "Success",
          output: null,
        });
        expect((yield* Clock.currentTimeMillis) - asked).toBeLessThan(2_500);
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 7 } } },
          "run-end",
        ]);
        expect(entriesOf(home, session).at(-1)?.data).toStrictEqual({ _tag: "Interrupted" });
        expect(yield* modelCallsIn(home)).toHaveLength(1);
      }),
    60_000,
  );

  it.live(
    "records the restart's success when SIGTERM reaches the daemon before the supervisor's answer, and the next daemon resumes the run",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["script"]);
        yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, picoOn));
        const { daemon, client } = yield* daemonOn(home);
        const daemonFile = `${home}/state/daemon.json`;
        yield* fakeSupervisor(home, () =>
          Effect.runPromise(
            Effect.gen(function* () {
              daemon.kill("SIGTERM");
              yield* until(
                Effect.map(exists(daemonFile), (there) => !there),
                "the stopping daemon to remove daemon.json",
              );
              return Response.json({ launch: 2 }, { status: 202 });
            }),
          ),
        );
        const session = yield* scriptStarted(client, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* daemon.exited).toBe(0);
        expect(daemon.stderr()).not.toContain("waiting for the run that asked for the restart");
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 2 } } },
        ]);

        const next = yield* daemonOn(home);
        yield* runEnded(home, session);
        expect(actionResults(home, session).slice(4)).toStrictEqual([
          "resume",
          "model-result",
          "run-end",
        ]);
        expect((yield* modelCallsIn(home)).map(({ pid }) => pid)).toStrictEqual([
          daemon.pid,
          next.daemon.pid,
        ]);
      }),
    60_000,
  );

  it.live(
    "keeps waiting for the run that asked for the restart when another plugin's work calls an action in its session before the supervisor answers",
    () =>
      Effect.gen(function* () {
        const home = yield* homeWith(["script", "bystander"]);
        yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, picoOn));
        const { daemon, client } = yield* daemonOn(home);
        const daemonFile = `${home}/state/daemon.json`;
        yield* fakeSupervisor(home, () =>
          Effect.runPromise(
            Effect.gen(function* () {
              expect(yield* client.Call({ action: "bystander_poke", input: {} })).toStrictEqual({
                _tag: "Success",
                output: null,
              });
              daemon.kill("SIGTERM");
              yield* until(
                Effect.map(exists(daemonFile), (there) => !there),
                "the stopping daemon to remove daemon.json",
              );
              return Response.json({ launch: 2 }, { status: 202 });
            }),
          ),
        );
        const session = yield* scriptStarted(client, [[{ action: "pico_restart", input: {} }]]);
        expect(yield* daemon.exited).toBe(0);
        expect(daemon.stderr()).not.toContain("waiting for the run that asked for the restart");
        expect(actionResults(home, session).slice(2)).toStrictEqual([
          "model-result",
          { _tag: "Direct", call: "s0c0", outcome: { _tag: "Success", output: { launch: 2 } } },
        ]);
      }),
    60_000,
  );
});
