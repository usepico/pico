import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Scope from "effect/Scope";
import {
  ActionFailed,
  Actions,
  CallStop,
  Hooks,
  KernelApi,
  Paths,
  Plugin,
  type Uses,
} from "@usepico/kernel-api";
import { AutomationApi } from "@usepico/automation/api";
import { JobId, JobsApi } from "@usepico/jobs/api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import { Seq, TranscriptApi } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { AutomationToolsApi } from "./api.ts";
import { automationsGroup } from "./group.ts";
import { type Answer, keeper } from "./keeper.ts";
import { deleteWait } from "./limits.ts";
import {
  executionText,
  failure,
  listText,
  part,
  refusedText,
  shownPart,
  startedText,
} from "./model-text.ts";
import { openStore } from "./store.ts";

type RootServices = Actions | Uses<typeof AutomationApi.name> | Uses<typeof JobsApi.name>;

export const automationTools = Plugin.define(AutomationToolsApi, {
  requires: [KernelApi, AutomationApi, JobsApi, LoopApi, ToolsApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const store = yield* openStore(yield* Paths.data);
      const { keep, stop, forget } = keeper(store);
      // The kernel stops a call's calls when it ends, so calls that outlive a start run as roots.
      const root = yield* Deferred.make<Context.Context<RootServices>>();
      const inBackground = <A>(work: Effect.Effect<A, never, RootServices>) =>
        Deferred.await(root).pipe(
          Effect.flatMap((context) => Effect.provideContext(work, context)),
          Effect.tapCause((cause) =>
            Effect.logError(
              "pico/automation-tools lost track of an execution until pico restarts",
              cause,
            ),
          ),
          // Immediately, so that a stop is marked before the call that asked for it ends.
          Effect.forkIn(scope, { startImmediately: true }),
        );
      for (const begun of yield* store.all)
        yield* inBackground(keep(begun, yield* Deferred.make<Answer>()));
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.flatMap(Effect.context<RootServices>(), (context) =>
            Deferred.succeed(root, context),
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(forget(deleted.session), deleted),
        { stage: "extend", timeout: deleteWait },
      );
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, automationsGroup]),
        { stage: "extend" },
      );
      const known = Actions.call(AutomationApi.actions.automations, {});
      return {
        list: {
          run: () =>
            Effect.map(known, (automations) => ({ automations, text: listText(automations) })),
        },
        start: {
          run: ({ automation, payload, session }) =>
            Effect.gen(function* () {
              const { last } = yield* Actions.call(TranscriptApi.actions.read, {
                session,
                limit: 1,
              });
              const id = JobId.make(yield* newUlid);
              const answered = yield* Deferred.make<Answer>();
              const answer = yield* Effect.uninterruptibleMask((restore) =>
                Effect.gen(function* () {
                  const begun = { id, session, automation, payload, start: last ?? Seq.make(0) };
                  yield* store.insert(begun);
                  yield* inBackground(keep(begun, answered));
                  return yield* Effect.onInterrupt(restore(Deferred.await(answered)), () =>
                    Effect.flatMap(CallStop.reason, (reason) =>
                      reason === "shutdown" ? Effect.void : inBackground(stop(id)),
                    ),
                  );
                }),
              );
              if (answer._tag === "NoAutomation" || answer._tag === "InvalidPayload")
                return yield* ActionFailed.failed(refusedText(automation, answer, yield* known));
              if (answer._tag === "NoSession")
                return yield* ActionFailed.failed(failure.noSession(session));
              return { execution: id, text: startedText(automation, id) };
            }),
        },
        get: {
          run: ({ execution: id, offset = 0 }) =>
            Effect.gen(function* () {
              const execution = yield* Actions.call(AutomationApi.actions.get, { execution: id });
              if (execution === null) return yield* ActionFailed.failed(failure.noExecution(id));
              const text = executionText(execution);
              const total = text.length;
              if (offset >= total)
                return yield* ActionFailed.failed(failure.pastEnd(offset, total));
              const { shown, start, end } = part(text, offset);
              return {
                total,
                next: end < total ? end : null,
                text:
                  shown.length === total ? shown : `${shown}\n\n${shownPart(start, end, total)}`,
              };
            }),
        },
        cancel: {
          run: ({ job }) =>
            Effect.flatMap(Effect.flatMap(inBackground(stop(job)), Fiber.join), (stopped) =>
              stopped ? Effect.succeed(null) : ActionFailed.failed(failure.noJob(job)),
            ),
        },
      };
    }),
});

export default automationTools;
