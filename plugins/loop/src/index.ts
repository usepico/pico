import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Actions, Hooks, KernelApi, Plugin } from "@pico/kernel-api";
import { ModelsApi } from "@pico/plugin-models-next/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { LoopApi } from "./api.ts";
import { newEntry } from "./entry.ts";
import { driveRun } from "./run.ts";
import { runFibers } from "./run-fibers.ts";
import { openRunOf } from "./run-marks.ts";

export const loop = Plugin.define(LoopApi, {
  requires: [TranscriptApi, ModelsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const fibers = yield* runFibers(driveRun);
      const recover = Effect.gen(function* () {
        for (const { id } of yield* Actions.call(TranscriptApi.actions.list, {})) {
          const open = yield* openRunOf(id);
          if (open.start !== undefined)
            yield* fibers.offer({ session: id, start: open.start, resume: true });
        }
      }).pipe(
        Effect.catchCause((cause) => Effect.logError("the loop could not resume open runs", cause)),
      );
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.gen(function* () {
          yield* Effect.forkIn(fibers.supervise, scope);
          yield* Effect.forkIn(recover, scope);
        }),
      );
      return {
        create: {
          run: ({ id, cwd, model }) =>
            Effect.gen(function* () {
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
            }),
        },
        interrupt: {
          run: ({ session }) =>
            Effect.gen(function* () {
              while (true) {
                const open = yield* openRunOf(session);
                if (open.start === undefined) return { _tag: "Idle" } as const;
                const answer = yield* Actions.call(TranscriptApi.actions.write, {
                  session,
                  entries: [newEntry.runEnd({ _tag: "Interrupted" })],
                  expect: { last: open.last },
                });
                if (answer._tag === "Conflict") continue;
                const [seq] = answer._tag === "Written" ? answer.seqs : [];
                if (seq === undefined) return { _tag: "Idle" } as const;
                yield* fibers.stop(session, open.start);
                return { _tag: "Interrupted", seq } as const;
              }
            }),
        },
        delete: {
          run: ({ session }) =>
            Effect.andThen(
              fibers.stop(session),
              Actions.call(TranscriptApi.actions.delete, { session }),
            ),
        },
      };
    }),
});

export default loop;
