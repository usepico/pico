import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { ModelsApi } from "@usepico/models/api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { LoopApi } from "./api.ts";
import { type Input, newEntry, SessionModel } from "./entry.ts";
import type { InputId } from "./input-id.ts";
import { driveRun } from "./run.ts";
import { runFibers } from "./run-fibers.ts";
import { endOpenRun, firstInputAfter, openRunOf, seenBy } from "./run-marks.ts";

const decodeModel = Schema.decodeUnknownEffect(SessionModel);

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
      const resume = (session: SessionId) =>
        Effect.flatMap(openRunOf(session), (open) =>
          open.start === undefined
            ? Effect.void
            : fibers.offer({ session, start: open.start, resume: true }),
        ).pipe(
          Effect.catchCause((cause) =>
            Effect.logError("the loop could not resume the session's open run", cause),
          ),
          Effect.annotateLogs({ session }),
        );
      const recovered = yield* Deferred.make<void>();
      const recover = Effect.flatMap(Actions.call(TranscriptApi.actions.list, {}), (sessions) =>
        Effect.forEach(sessions, ({ id }) => resume(id), { discard: true }),
      ).pipe(
        Effect.catchCause((cause) =>
          Effect.logError("the loop could not list sessions to resume", cause),
        ),
        Effect.ensuring(Deferred.succeed(recovered, undefined)),
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* Effect.forkIn(fibers.supervise, scope);
            yield* Effect.forkIn(recover, scope);
          }),
        { stage: "init" },
      );
      const changed = yield* PubSub.unbounded<SessionId>();
      const deliver = (session: SessionId, id: InputId, data: typeof Input.Type) =>
        Effect.gen(function* () {
          yield* Deferred.await(recovered);
          const input = newEntry.input(id, data);
          while (true) {
            const open = yield* openRunOf(session);
            const answer = yield* Actions.call(TranscriptApi.actions.write, {
              session,
              entries: open.start === undefined ? [input, newEntry.runStart] : [input],
              expect: { last: open.last },
            });
            if (answer._tag === "NoSession") return answer;
            if (answer._tag === "Duplicate") return { _tag: "Duplicate", seq: answer.seq } as const;
            if (answer._tag === "Conflict") continue;
            const [seq, start] = answer.seqs;
            if (seq === undefined) return yield* Effect.die("the transcript wrote no input");
            if (start !== undefined) yield* fibers.offer({ session, start, resume: false });
            return { _tag: "Sent", seq } as const;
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
          run: ({ session, id, text }, call) => deliver(session, id, { from: call.by, text }),
        },
        notify: {
          run: ({ session, id, text }, call) =>
            deliver(session, id, { from: call.by, text, notice: true }),
        },
        model: {
          run: ({ session }) =>
            Effect.gen(function* () {
              const {
                entries: [entry],
              } = yield* Actions.call(TranscriptApi.actions.read, {
                session,
                where: { _tag: "In", field: "kind", values: ["model"] },
                order: "desc",
                limit: 1,
              });
              if (entry === undefined) return { _tag: "NoSession" } as const;
              return yield* Effect.orDie(decodeModel(entry.data));
            }),
        },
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
              const ended = yield* endOpenRun(session, { _tag: "Interrupted" });
              if (ended._tag === "NoOpenRun") {
                yield* fibers.stop(session, ended.last ?? undefined);
                return { _tag: "Idle" } as const;
              }
              yield* fibers.stop(session, ended.seq);
              return { _tag: "Interrupted", seq: ended.seq } as const;
            }),
        },
        delete: {
          run: ({ session }) =>
            Actions.call(TranscriptApi.actions.delete, { session }).pipe(
              Effect.ensuring(PubSub.publish(changed, session)),
              Effect.tap(fibers.stop(session)),
            ),
        },
      };
    }),
});

export default loop;
