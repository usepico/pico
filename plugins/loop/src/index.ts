import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { StatsApi } from "@usepico/stats/api";
import { LoopApi } from "./api.ts";
import { archivedRuns } from "./archived-runs.ts";
import { awaitInput } from "./await-input.ts";
import { boundedLine } from "./bounded.ts";
import { deletion, refusal } from "./deletion.ts";
import { deliveryOf, entriesOf, notHeld, type Sender, startWithin } from "./delivery.ts";
import { type Input, interrupted, newEntry } from "./entry.ts";
import type { InputId } from "./input-id.ts";
import { pluginsOn } from "./plugins-on.ts";
import { recovery } from "./run/recover.ts";
import { renderSession } from "./request/render.ts";
import { driveRun } from "./run/run.ts";
import { resumeGate } from "./run/resume-gate.ts";
import { runFibers } from "./run/run-fibers.ts";
import { endOpenRun, newestArchiveSeq, openRunOf, sessionModel, stateOf } from "./run/run-marks.ts";
import { sentInput } from "./sent-input.ts";
import { sessionGates } from "./session-gate.ts";
import { sharedStates } from "./states.ts";
import { inputsOf, requestsOf, runsOf, toolsOf } from "./stats.ts";

const aboutLength = 200;

export const loop = Plugin.define(LoopApi, {
  requires: [KernelApi, TranscriptApi, ModelsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const gate = resumeGate();
      const fibers = yield* runFibers(
        driveRun,
        (session) =>
          openRunOf(session).pipe(
            Effect.map(({ start }) => start),
            Effect.catchCause((cause) =>
              Effect.as(
                Effect.logError(
                  "the loop could not read whether the session has an open run",
                  cause,
                ),
                undefined,
              ),
            ),
            Effect.annotateLogs({ session }),
          ),
        gate,
      );
      const states = yield* Deferred.make<Effect.Success<typeof sharedStates>>();
      const changed = yield* PubSub.unbounded<SessionId>();
      const deleted = deletion(changed);
      type Deletion = Effect.Effect<
        typeof LoopApi.actions.delete.output.Type,
        Effect.Error<ReturnType<typeof deleted>>,
        Effect.Services<ReturnType<typeof deleted>>
      >;
      const background =
        yield* Queue.unbounded<Effect.Effect<void, never, Effect.Services<Deletion>>>();
      const gates = sessionGates<
        Effect.Success<Deletion>,
        Effect.Error<Deletion>,
        Effect.Services<Deletion>
      >((effect) => Effect.asVoid(Queue.offer(background, effect)));
      const { archivedHook, owed, paid } = archivedRuns((effect) =>
        Effect.asVoid(Queue.offer(background, effect)),
      );
      const { recovered, recover } = yield* recovery(fibers.offer, owed, (session, effect) =>
        gates.alone(session, paid(session, effect)),
      );
      const alone = <A, E, R>(session: SessionId, effect: Effect.Effect<A, E, R>) =>
        Effect.andThen(Deferred.await(recovered), gates.alone(session, paid(session, effect)));
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* Effect.forkIn(fibers.supervise, scope);
            yield* Effect.forkIn(
              Effect.forever(
                Effect.flatMap(Queue.take(background), (effect) => Effect.forkIn(effect, scope)),
              ),
              scope,
            );
            const { resume } = yield* Hooks.run(
              LoopApi.hooks["resume-runs"],
              { resume: true },
              { plugins: "all" },
            );
            gate.decide(resume);
            yield* Effect.forkIn(recover, scope);
            const shared = yield* Scope.provide(sharedStates, scope);
            yield* Deferred.succeed(states, shared);
            yield* Effect.forkIn(Stream.runDrain(shared), scope);
          }),
        { stage: "init" },
      );
      const deliver = (session: SessionId, id: InputId, data: typeof Input.Type, sender: Sender) =>
        Effect.gen(function* () {
          yield* Deferred.await(recovered);
          const input = newEntry.input(id, data);
          while (true) {
            const { state, last } = yield* stateOf(session);
            const delivery = deliveryOf(state, sender);
            if (delivery._tag === "Refuse") return { _tag: "NoSession" } as const;
            const within = yield* startWithin(session, data.start, last);
            if (within._tag === "NoSession") return within;
            const answer = yield* Actions.call(TranscriptApi.actions.write, {
              session,
              entries: entriesOf(delivery, input),
              expect: { last },
            });
            if (answer._tag === "NoSession") return answer;
            if (answer._tag === "Duplicate") return { _tag: "Duplicate", seq: answer.seq } as const;
            if (answer._tag === "Conflict") continue;
            const seq = answer.seqs[delivery._tag === "Unarchive" ? 1 : 0];
            if (seq === undefined) return yield* Effect.die("the transcript wrote no input");
            switch (delivery._tag) {
              case "Join":
                if (sender === "send" && gate.wake(session))
                  yield* fibers.offer({ session, start: delivery.start, resume: true });
                return { _tag: "Sent", seq } as const;
              case "Hold":
                return { _tag: "Held", seq } as const;
              case "Start":
              case "Unarchive": {
                const start = answer.seqs.at(-1);
                if (start === undefined)
                  return yield* Effect.die("the transcript wrote no run-start");
                if (sender === "send") gate.wake(session);
                yield* fibers.offer({ session, start, resume: false });
                if (delivery._tag === "Unarchive") yield* archivedHook(session, false);
                return { _tag: "Sent", seq } as const;
              }
            }
          }
        }).pipe(
          Effect.onError(() => fibers.find(session)),
          Effect.ensuring(PubSub.publish(changed, session)),
        );
      yield* Hooks.on(
        StatsApi.hooks.sources,
        (all) =>
          Effect.succeed([
            ...all,
            { kind: "input", action: LoopApi.actions.inputs.name },
            { kind: "run", action: LoopApi.actions.runs.name },
            { kind: "request", action: LoopApi.actions.requests.name },
            { kind: "tool", action: LoopApi.actions.tools.name },
          ]),
        { stage: "extend" },
      );
      return {
        inputs: { run: ({ after }) => inputsOf(after) },
        runs: { run: ({ after }) => runsOf(after) },
        requests: { run: ({ after }) => requestsOf(after) },
        tools: { run: ({ after }) => toolsOf(after) },
        states: { run: () => Deferred.await(states) },
        create: {
          run: ({ id, cwd, model }) =>
            Effect.gen(function* () {
              yield* Actions.call(ModelsApi.actions.check, { model });
              const created = yield* Actions.call(TranscriptApi.actions.create, { id, cwd });
              yield* Actions.call(TranscriptApi.actions.write, {
                session: id,
                entries: [newEntry.model(model)],
              });
              return created;
            }),
        },
        send: {
          run: ({ session, id, ...said }, call) =>
            Effect.flatMap(sentInput(session, { from: call.by, ...said }), (input) =>
              alone(session, Effect.flatMap(deliver(session, id, input, "send"), notHeld)),
            ),
        },
        notify: {
          run: ({ session, id, text, start }, call) =>
            deliver(session, id, { from: call.by, text, notice: true, start }, "notice"),
        },
        model: {
          run: ({ session }) =>
            Effect.map(sessionModel(session), (found) => found ?? ({ _tag: "NoSession" } as const)),
        },
        "set-model": {
          run: ({ session, model }) =>
            Effect.gen(function* () {
              yield* Actions.call(ModelsApi.actions.check, { model });
              while (true) {
                const { state, last } = yield* stateOf(session);
                const current = yield* sessionModel(session);
                if (state._tag === "Deleting" || current === undefined)
                  return { _tag: "NoSession" } as const;
                if (Equal.equals(current.model, model)) return { _tag: "Unchanged" } as const;
                const answer = yield* Actions.call(TranscriptApi.actions.write, {
                  session,
                  entries: [newEntry.switchedModel(model)],
                  expect: { last },
                });
                if (answer._tag === "NoSession") return answer;
                if (answer._tag === "Conflict") continue;
                if (answer._tag === "Duplicate")
                  return yield* Effect.die(
                    "the transcript took a keyless model entry as a duplicate",
                  );
                const [seq] = answer.seqs;
                if (seq === undefined)
                  return yield* Effect.die("the transcript wrote no model entry");
                return { _tag: "Set", seq } as const;
              }
            }),
        },
        render: { run: ({ session }) => renderSession(session) },
        "plugins-on": { run: ({ session }) => pluginsOn(session) },
        "await-input": {
          timeout: ({ timeout }) => Duration.seconds(timeout + 5),
          run: awaitInput(changed),
        },
        "wait-for-user": {
          run: ({ session, about }) =>
            Effect.gen(function* () {
              const line = boundedLine(about ?? "", aboutLength);
              while (true) {
                const { start, last } = yield* openRunOf(session);
                if (start === undefined) return { _tag: "Idle" } as const;
                const answer = yield* Actions.call(TranscriptApi.actions.write, {
                  session,
                  entries: [newEntry.waitForUser(line === "" ? null : line)],
                  expect: { last },
                });
                if (answer._tag === "NoSession") return { _tag: "Idle" } as const;
                if (answer._tag !== "Conflict") return { _tag: "WaitingForUser" } as const;
              }
            }),
        },
        interrupt: {
          run: ({ session }) =>
            Effect.gen(function* () {
              const ended = yield* endOpenRun(session, interrupted, fibers.held);
              if (ended._tag === "NoOpenRun") {
                yield* fibers.stop(session, ended.last ?? undefined);
                return { _tag: "Idle" } as const;
              }
              yield* fibers.stop(session, ended.seq);
              return { _tag: "Interrupted", seq: ended.seq } as const;
            }),
        },
        archive: {
          run: ({ session, archived, unchangedSince }) =>
            alone(
              session,
              Effect.gen(function* () {
                while (true) {
                  const { state, last } = yield* stateOf(session);
                  if (state._tag === "Deleting") return { _tag: "NoSession" } as const;
                  const newer =
                    unchangedSince !== undefined &&
                    ((yield* newestArchiveSeq(session)) ?? 0) > unchangedSince;
                  if ((state._tag === "Archived") === archived || newer)
                    return last === null &&
                      (yield* Actions.call(TranscriptApi.actions.session, { session })) === null
                      ? ({ _tag: "NoSession" } as const)
                      : ({ _tag: "Unchanged" } as const);
                  const answer = yield* Actions.call(TranscriptApi.actions.write, {
                    session,
                    entries:
                      state._tag === "Open"
                        ? [
                            ...(yield* fibers.held.ending(session, state.start, interrupted)),
                            newEntry.archive(archived, unchangedSince),
                          ]
                        : [newEntry.archive(archived, unchangedSince)],
                    expect: { last },
                  });
                  if (answer._tag === "NoSession") return answer;
                  if (answer._tag === "Conflict") continue;
                  if (answer._tag === "Duplicate")
                    return yield* Effect.die(
                      "the transcript took a keyless archive as a duplicate",
                    );
                  const seq = answer.seqs.at(-1);
                  if (seq === undefined)
                    return yield* Effect.die("the transcript wrote no archive");
                  if (archived) yield* fibers.stop(session, seq);
                  yield* archivedHook(session, archived);
                  return { _tag: "Archived", seq } as const;
                }
              }),
            ),
        },
        delete: {
          run: ({ session }) =>
            Effect.andThen(
              Deferred.await(recovered),
              gates.deleting(
                session,
                Effect.flatMap(
                  gates.alone(session, paid(session, refusal(session))),
                  (refused): Deletion =>
                    refused === undefined ? deleted(session) : Effect.succeed(refused),
                ),
              ),
            ),
        },
      };
    }),
});

export default loop;
