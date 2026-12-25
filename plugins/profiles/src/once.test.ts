import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Schema from "effect/Schema";
import * as TestClock from "effect/testing/TestClock";
import { Action, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { called, said, toolNamesIn } from "@usepico/pi/testing";
import { ProfilesApi } from "@usepico/profiles/api";
import { ToolsApi } from "@usepico/tools/api";
import {
  assign,
  countingKit,
  notesPlugin,
  readOnly,
  S1,
  S2,
  S3,
  ShellApi,
  shellPlugin,
  tempDir,
  turn,
  untilSleeping,
  withKernel,
} from "../test/profiles.ts";

const withTools = [notesPlugin, shellPlugin().definition];
const settings = { profiles: { worker: { off: [ShellApi.name] } } };
const workerTools = ["notes_read", "notes_write"];
const every = [...workerTools, "shell_run", "tool_search", "tool_run"];

const reading = [[called("call_1", "notes_read", {})], [said("空的")]];

// A pico whose S1 and S2 were assigned worker before it started.
const assignedBefore = Effect.gen(function* () {
  const dir = yield* tempDir;
  yield* withKernel(
    dir,
    [],
    settings,
    [],
    Effect.andThen(assign(S1, "worker"), assign(S2, "worker")),
  );
  return dir;
});

const briefly = { timeout: Duration.seconds(1) };

const answerOf = <A, E extends { readonly message: string }, R>(call: Effect.Effect<A, E, R>) =>
  Effect.map(Effect.result(call), (result) =>
    result._tag === "Failure" ? result.failure.message : result.success,
  );

const timedOut = "pico/profiles/assign timed out after 1s";

describe("the profiles are collected", () => {
  it.effect(
    "once in the life of a pico, for every assign, request, tool call, render and search, and not at all for a session with no profile",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const kit = countingKit();
        const { result, bodies } = yield* withKernel(
          dir,
          [...reading, ...reading, ...reading],
          settings,
          [kit.definition, ...withTools],
          Effect.gen(function* () {
            yield* turn(S3, 1);
            const none = kit.runs();
            yield* assign(S1, "acme/ro");
            yield* assign(S2, "worker");
            yield* turn(S1, 1);
            yield* turn(S1, 2);
            yield* Actions.call(LoopApi.actions.render, { session: S1 });
            yield* Actions.call(ToolsApi.actions.search, {
              session: S1,
              cwd: "/tmp/w",
              query: "notes",
            });
            return { none, some: kit.runs() };
          }),
        );
        expect(result).toStrictEqual({ none: 0, some: 1 });
        expect(bodies.map(toolNamesIn)).toStrictEqual([
          every,
          every,
          ...reading.map(() => ["notes_read"]),
          ...reading.map(() => ["notes_read"]),
        ]);
        const next = countingKit();
        yield* withKernel(dir, reading, settings, [next.definition, ...withTools], turn(S1, 3));
        expect(next.runs()).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "again after they did not arrive within 3 seconds, which ends the run of a session with a profile Failed before a request goes out, while a session without one runs",
    () =>
      Effect.gen(function* () {
        const dir = yield* assignedBefore;
        const hanging = yield* Deferred.make<void>();
        const kit = countingKit((run) =>
          run === 1
            ? Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never)
            : Effect.void,
        );
        const run = yield* Effect.forkChild(
          withKernel(
            dir,
            [[said("好")], [said("好")]],
            settings,
            [kit.definition, ...withTools],
            Effect.gen(function* () {
              yield* turn(S3, 1);
              const late = yield* turn(S1, 1);
              yield* turn(S1, 2);
              return late;
            }),
          ),
        );
        yield* Deferred.await(hanging);
        yield* untilSleeping(3000);
        yield* TestClock.adjust("3 seconds");
        const { result, requests, bodies } = yield* Fiber.join(run);
        expect(result.at(-1)?.data).toStrictEqual({
          _tag: "Failed",
          error:
            "the hook pico/loop/plugins failed, because the handler of pico/profiles failed; the details are in pico's log",
        });
        expect(requests.map(({ session }) => session)).toStrictEqual([S3, S1]);
        expect(bodies.map(toolNamesIn)).toStrictEqual([every, workerTools]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "again after they did not arrive within 3 seconds, which fails an assign with that reason and gives the session no profile",
    () =>
      Effect.gen(function* () {
        const hanging = yield* Deferred.make<void>();
        const kit = countingKit((run) =>
          run === 1
            ? Effect.andThen(Deferred.succeed(hanging, undefined), Effect.never)
            : Effect.void,
        );
        const run = yield* Effect.forkChild(
          withKernel(
            yield* tempDir,
            [],
            settings,
            [kit.definition],
            Effect.gen(function* () {
              const late = yield* answerOf(assign(S1, "worker"));
              const had = yield* Actions.call(ProfilesApi.actions.of, { session: S1 });
              return { late, had, next: yield* assign(S1, "worker") };
            }),
          ),
        );
        yield* Deferred.await(hanging);
        yield* untilSleeping(3000);
        yield* TestClock.adjust("3 seconds");
        const { result } = yield* Fiber.join(run);
        expect(result).toStrictEqual({
          late: "the profiles did not arrive within 3 seconds",
          had: null,
          next: { _tag: "Assigned" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "once for two runs that wait at the same moment, though the user interrupts the one that asked first",
    () =>
      Effect.gen(function* () {
        const dir = yield* assignedBefore;
        const waiting = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const kit = countingKit(() =>
          Effect.andThen(Deferred.succeed(waiting, undefined), Deferred.await(go)),
        );
        const { result, bodies } = yield* withKernel(
          dir,
          [[said("好")], [said("好")]],
          settings,
          [kit.definition, ...withTools],
          Effect.gen(function* () {
            const first = yield* Effect.forkChild(turn(S1, 1));
            yield* Deferred.await(waiting);
            yield* TestClock.adjust("1 second");
            const second = yield* Effect.forkChild(turn(S2, 1));
            // The kernel gives the handler of pico/profiles that waits for the second run 10 seconds.
            yield* untilSleeping(10_000);
            yield* Actions.call(LoopApi.actions.interrupt, { session: S1 });
            const stopped = yield* Fiber.join(first);
            yield* Deferred.succeed(go, undefined);
            const ended = yield* Fiber.join(second);
            yield* turn(S1, 2);
            return [stopped, ended].map((entries) => entries.at(-1)?.data);
          }),
        );
        expect(result).toStrictEqual([{ _tag: "Interrupted" }, { _tag: "Done" }]);
        expect(bodies.map(toolNamesIn)).toStrictEqual([workerTools, workerTools]);
        expect(kit.runs()).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect("again for the next assign when the only one that waited for them has timed out", () =>
    Effect.gen(function* () {
      const waiting = yield* Deferred.make<void>();
      const kit = countingKit((run) =>
        run === 1
          ? Effect.andThen(Deferred.succeed(waiting, undefined), Effect.never)
          : Effect.void,
      );
      const { result } = yield* withKernel(
        yield* tempDir,
        [],
        settings,
        [kit.definition],
        Effect.gen(function* () {
          const only = yield* Effect.forkChild(
            answerOf(
              Actions.call(
                ProfilesApi.actions.assign,
                { session: S1, profile: "acme/ro" },
                briefly,
              ),
            ),
          );
          yield* Deferred.await(waiting);
          yield* TestClock.adjust("1 second");
          return [yield* Fiber.join(only), yield* assign(S1, "acme/ro")];
        }),
      );
      expect(result).toStrictEqual([timedOut, { _tag: "Assigned" }]);
      expect(kit.runs()).toBe(2);
    }).pipe(Effect.scoped),
  );
});

const LoaderApi = Plugin.api("acme/loader", {
  actions: {
    load: Action.query({
      description: "Load a profile.",
      timeout: Duration.minutes(1),
      output: Schema.String,
    }),
  },
});

describe("a define handler that calls an action", () => {
  it.effect(
    "still defines its profiles for the callers that wait and those that come later, when the call that asked first times out while the action runs",
    () =>
      Effect.gen(function* () {
        const loading = yield* Deferred.make<void>();
        const go = yield* Deferred.make<void>();
        const loader = Plugin.define(LoaderApi, {
          requires: [ProfilesApi],
          setup: () =>
            Effect.as(
              Hooks.on(
                ProfilesApi.hooks.define,
                (all) =>
                  Effect.map(Actions.call(LoaderApi.actions.load, {}), (name) => [
                    ...all,
                    { ...readOnly, name },
                  ]),
                { stage: "extend" },
              ),
              {
                load: {
                  run: () =>
                    Effect.as(
                      Effect.andThen(Deferred.succeed(loading, undefined), Deferred.await(go)),
                      "acme/loaded",
                    ),
                },
              },
            ),
        });
        const { result } = yield* withKernel(
          yield* tempDir,
          [],
          {},
          [loader],
          Effect.gen(function* () {
            const first = yield* Effect.forkChild(
              answerOf(
                Actions.call(
                  ProfilesApi.actions.assign,
                  { session: S1, profile: "acme/loaded" },
                  briefly,
                ),
              ),
            );
            yield* Deferred.await(loading);
            const second = yield* Effect.forkChild(assign(S2, "acme/loaded"));
            yield* untilSleeping(5000);
            yield* Effect.yieldNow;
            yield* TestClock.adjust("1 second");
            const gone = yield* Fiber.join(first);
            yield* Deferred.succeed(go, undefined);
            return [gone, yield* Fiber.join(second), yield* assign(S3, "acme/loaded")];
          }),
        );
        expect(result).toStrictEqual([timedOut, { _tag: "Assigned" }, { _tag: "Assigned" }]);
      }).pipe(Effect.scoped),
  );
});
