import * as Cause from "effect/Cause";
import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import {
  Actions,
  type HandlerServices,
  Hooks,
  KernelApi,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { CompactionApi } from "./api.ts";
import { collapsed } from "./collapse.ts";
import { compactSession } from "./compact.ts";
import { sessionJobs } from "./jobs.ts";
import { dueForSummary, usedTokens } from "./trigger.ts";

type Request = typeof LoopApi.hooks.request.value.Type;

type JobServices =
  | HandlerServices
  | Uses<typeof LoopApi.name>
  | Uses<typeof ModelsApi.name>
  | Uses<typeof TranscriptApi.name>;

export const compaction = Plugin.define(CompactionApi, {
  requires: [LoopApi, ModelsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const jobs = sessionJobs(scope);
      const failedAt = new Map<SessionId, number>();
      // A request handler's actions run under the call that rendered the request, which may end
      // before the summary does; background jobs run under no call, as started handlers do.
      const unparented = yield* Deferred.make<Context.Context<JobServices>>();
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<JobServices>(), (services) =>
            Effect.asVoid(Deferred.succeed(unparented, services)),
          ),
        { stage: "init" },
      );
      const inBackground = (session: SessionId, used: number) =>
        Effect.flatMap(Deferred.await(unparented), (services) =>
          Effect.provideContext(compactSession(session), services),
        ).pipe(
          Effect.flatMap((outcome) =>
            Effect.sync(() => {
              if (outcome._tag === "Compacted") failedAt.delete(session);
            }),
          ),
          Effect.catchCause((cause) =>
            Cause.hasInterruptsOnly(cause)
              ? Effect.void
              : Effect.andThen(
                  Effect.sync(() => failedAt.set(session, used)),
                  Effect.logError("the session's summary failed, so it was not compacted", cause),
                ),
          ),
          Effect.annotateLogs({ session }),
        );
      const trigger = ({ session, model, entries }: Request) =>
        Effect.gen(function* () {
          const used = usedTokens(entries);
          if (used === undefined || jobs.has(session)) return;
          const { contextWindow } = yield* Actions.call(ModelsApi.actions.check, { model });
          if (dueForSummary(used, contextWindow, failedAt.get(session)))
            yield* jobs.start(session, inBackground(session, used));
        });
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.succeed({ ...request, entries: collapsed(request.entries, CompactionApi.name) }),
        { stage: "filter" },
      );
      yield* Hooks.on(LoopApi.hooks.request, (request) => Effect.as(trigger(request), request), {
        stage: "final",
      });
      yield* Hooks.on(
        LoopApi.hooks.archived,
        (value) =>
          Effect.as(value.archived ? jobs.stop(value.session, "Archived") : Effect.void, value),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (value) =>
          Effect.as(
            Effect.andThen(
              jobs.stop(value.session, "Deleted"),
              Effect.sync(() => failedAt.delete(value.session)),
            ),
            value,
          ),
        { stage: "extend" },
      );
      return {
        compact: {
          run: ({ session }) =>
            Effect.gen(function* () {
              const started = yield* jobs.start(session, compactSession(session));
              if (started === undefined) return { _tag: "Busy" } as const;
              const exit = yield* Fiber.await(started.fiber).pipe(
                Effect.onInterrupt(() => Fiber.interrupt(started.fiber)),
              );
              const reason = started.stopped();
              if (
                Exit.isFailure(exit) &&
                Cause.hasInterruptsOnly(exit.cause) &&
                reason !== undefined
              )
                return { _tag: "Dropped", reason } as const;
              const outcome = yield* exit;
              if (outcome._tag === "Compacted") failedAt.delete(session);
              return outcome;
            }),
        },
      };
    }),
});

export default compaction;
