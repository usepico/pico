import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import { ActionFailed, Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";
import { archivedRuns } from "./archived-runs.ts";
import { deletion, refusal } from "./deletion.ts";
import { deliveryOf, entriesOf, type Sender } from "./delivery.ts";
import { type Input, interrupted, newEntry } from "./entry.ts";
import type { InputId } from "./input-id.ts";
import { recovery } from "./run/recover.ts";
import { renderSession } from "./request/render.ts";
import { driveRun } from "./run/run.ts";
import { runFibers } from "./run/run-fibers.ts";
import {
  endOpenRun,
  firstInputAfter,
  newestArchiveSeq,
  openRunOf,
  seenBy,
  sessionModel,
  stateOf,
} from "./run/run-marks.ts";
import { sessionGates } from "./session-gate.ts";

export const loop = Plugin.define(LoopApi, {
  requires: [TranscriptApi, ModelsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const fibers = yield* runFibers(driveRun, (session) =>
        openRunOf(session).pipe(
          Effect.map(({ start }) => start),
          Effect.catchCause((cause) =>
            Effect.as(
              Effect.logError("the loop could not read whether the session has an open run", cause),
              undefined,
            ),
          ),
          Effect.annotateLogs({ session }),
        ),
      );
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
            yield* Effect.forkIn(recover, scope);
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
                return { _tag: "Sent", seq } as const;
              case "Hold":
                return { _tag: "Held", seq } as const;
              case "Start":
              case "Unarchive": {
                const start = answer.seqs.at(-1);
                if (start === undefined)
                  return yield* Effect.die("the transcript wrote no run-start");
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
      const firstLook = (session: SessionId) =>
        Effect.gen(function* () {
          const { last: start } = yield* Actions.call(TranscriptApi.actions.read, {
            session,
            order: "desc",
            limit: 1,
          });
          const changes = yield* PubSub.subscribe(changed);
          const seen = yield* Effect.catchTag(seenBy(session), "SchemaError", Effect.die);
          const after =
            seen === undefined || start === null ? undefined : seen < start ? seen : start;
          return { changes, after };
        });
      const inputAfter = (session: SessionId, after: Seq | undefined) =>
        Effect.gen(function* () {
          if ((yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
            return { _tag: "NoSession" } as const;
          const input = yield* firstInputAfter(session, after);
          return input === undefined ? undefined : ({ _tag: "Arrived", seq: input } as const);
        });
      return {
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
          run: ({ session, id, text, images = [] }, call) => {
            const foreign = images.find((image) => image.session !== session);
            if (foreign !== undefined)
              return ActionFailed.failed(
                `the image ${foreign.hash} belongs to session ${foreign.session}, not to ${session}`,
              );
            const data = { from: call.by, text, ...(images.length > 0 && { images }) };
            return alone(
              session,
              Effect.flatMap(deliver(session, id, data, "send"), (answer) =>
                answer._tag === "Held"
                  ? Effect.die("pico/loop held a send, which starts a run on a held session")
                  : Effect.succeed(answer),
              ),
            );
          },
        },
        notify: {
          run: ({ session, id, text }, call) =>
            deliver(session, id, { from: call.by, text, notice: true }, "notice"),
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
        "await-input": {
          timeout: ({ timeout }) => Duration.seconds(timeout + 5),
          run: ({ session, timeout }) =>
            Effect.scoped(
              Effect.gen(function* () {
                const looked = firstLook(session);
                const arrival = Effect.gen(function* () {
                  const { changes, after } = yield* looked;
                  while (true) {
                    const now = yield* inputAfter(session, after);
                    if (now !== undefined) return now;
                    yield* Effect.repeat(PubSub.take(changes), {
                      until: (changedSession) => changedSession === session,
                    });
                  }
                });
                return Option.getOrElse(
                  yield* Effect.timeoutOption(arrival, Duration.seconds(timeout)),
                  () => ({ _tag: "TimedOut" }) as const,
                );
              }),
            ),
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
