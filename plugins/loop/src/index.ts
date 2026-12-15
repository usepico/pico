import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Actions, Hooks, KernelApi, Plugin } from "@pico/kernel-api";
import { ModelsApi } from "@pico/plugin-models/api";
import { type SessionId, TranscriptApi } from "@pico/plugin-transcript/api";
import { LoopApi } from "./api.ts";
import { newEntry } from "./entry.ts";
import { driveRun } from "./run.ts";
import { runFibers } from "./run-fibers.ts";
import { endOpenRun, openRunOf } from "./run-marks.ts";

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
        { before: "*" },
      );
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
          run: ({ session, id, text }, call) =>
            Effect.gen(function* () {
              yield* Deferred.await(recovered);
              const input = newEntry.input(id, call.by, text);
              while (true) {
                const open = yield* openRunOf(session);
                const answer = yield* Actions.call(TranscriptApi.actions.write, {
                  session,
                  entries: open.start === undefined ? [input, newEntry.runStart] : [input],
                  expect: { last: open.last },
                });
                if (answer._tag === "NoSession") return answer;
                if (answer._tag === "Duplicate")
                  return { _tag: "Duplicate", seq: answer.seq } as const;
                if (answer._tag === "Conflict") continue;
                const [seq, start] = answer.seqs;
                if (seq === undefined) return yield* Effect.die("the transcript wrote no input");
                if (start !== undefined) yield* fibers.offer({ session, start, resume: false });
                return { _tag: "Sent", seq } as const;
              }
            }).pipe(Effect.onError(() => fibers.find(session))),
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
            Effect.tap(
              Actions.call(TranscriptApi.actions.delete, { session }),
              fibers.stop(session),
            ),
        },
      };
    }),
});

export default loop;
