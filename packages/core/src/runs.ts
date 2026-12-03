import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type { Caller, Context, ModelRef, RunEnd, Seq, SessionId } from "@pico/plugin-api";
import type { ActionsState } from "./actions.ts";
import { callsOf } from "./core-apply.ts";
import { failure } from "./invoke.ts";
import { callByName } from "./named-call.ts";
import { offeredActions } from "./offered-actions.ts";
import { callProvider } from "./providers.ts";
import { resultText } from "./result-text.ts";
import { retryOf } from "./retry.ts";
import { hasWaitingInput, unansweredCalls } from "./run-entries.ts";
import type { Input } from "./rows.ts";
import { contextBuilder } from "./session-context.ts";
import { sessionCache } from "./session-cache.ts";
import type { Store } from "./store.ts";

const failed = (error: string): RunEnd => ({ _tag: "Failed", error });

const ended = (error: string) => ({ _tag: "Ended", runEnd: failed(error) }) as const;

const hasModel = (context: Context): context is Context & { readonly model: ModelRef } =>
  context.model !== undefined;

const changed = (sent: Context, applied: Context): boolean =>
  sent.model !== applied.model ||
  sent.system !== applied.system ||
  sent.actions !== applied.actions ||
  sent.messages !== applied.messages;

export const runs = (store: Store["Service"], state: Pick<ActionsState, "registry" | "startup">) =>
  Effect.gen(function* () {
    const core = yield* Effect.context<never>();
    const prepared = yield* Effect.cached(
      Effect.map(state.startup.started, (started) => ({
        providers: started.providers,
        builder: contextBuilder(
          store,
          started.context,
          offeredActions(Array.from(state.registry.values(), ({ action }) => action)),
          resultText(state.registry),
        ),
      })),
    );
    const cache = yield* sessionCache(
      store,
      Effect.map(prepared, ({ builder }) => builder),
    );
    const fibers = yield* FiberSet.make<void>();

    const run = (session: SessionId) =>
      Effect.gen(function* () {
        const { providers } = yield* prepared;
        while (true) {
          const step = yield* cache.use(session, ({ built: sent, through }) =>
            Effect.gen(function* () {
              const { context } = sent;
              if (!hasModel(context)) return ended("no model selected");
              const provider = providers.get(context.model.provider);
              if (provider === undefined)
                return ended(`no provider named ${context.model.provider} is registered`);
              const result = yield* callProvider(provider, context);
              const entry = yield* store.append(session, "model-result", {
                ...result,
                model: context.model,
                seen: sent.lastSeq,
              });
              const { before, applied } = yield* through(entry.seq);
              return {
                _tag: "Called",
                sent,
                entry,
                changed: changed(before.context, applied.context),
                stalls: applied.stalls,
              } as const;
            }),
          );
          if (step._tag === "Ended") return step.runEnd;
          const { sent, entry } = step;
          const { context } = sent;
          const reply = entry.data;
          if (reply._tag === "Error") {
            const retry = retryOf(reply.error, step.changed, step.stalls);
            if (retry._tag === "Stop") return failed(retry.error);
            if (retry._tag === "After") yield* Effect.sleep(retry.delay);
            continue;
          }
          const calls = callsOf(reply);
          if (calls.length === 0) return { _tag: "Done" } satisfies RunEnd;
          const by: Caller = { _tag: "Model", reply: entry.seq, seen: sent.lastSeq };
          for (const part of calls)
            yield* Effect.uninterruptibleMask((restore) =>
              restore(callByName(state, { session, part, by }, context.actions)).pipe(
                Effect.flatMap((outcome) =>
                  store.append(session, "action-result", {
                    _tag: "Direct",
                    call: part.id,
                    outcome,
                  }),
                ),
              ),
            );
        }
      });

    const end = (session: SessionId, runStart: Seq, runEnd: RunEnd) =>
      Effect.gen(function* () {
        for (const call of unansweredCalls(yield* store.read(session, { after: runStart })))
          yield* store.append(session, "action-result", {
            _tag: "Direct",
            call,
            outcome: failure("interrupted", "the run ended before this call's result was written"),
          });
        return yield* store.transaction(
          Effect.gen(function* () {
            yield* store.append(session, "run-end", runEnd);
            if (hasWaitingInput(runStart, yield* store.runMarks(session, runStart)))
              return (yield* store.append(session, "run-start", {})).seq;
            return undefined;
          }),
        );
      });

    const runsOf = (session: SessionId, first: Seq) =>
      Effect.gen(function* () {
        let runStart: Seq | undefined = first;
        while (runStart !== undefined) {
          const runEnd = yield* run(session).pipe(
            Effect.catchCause((cause) =>
              Effect.logError("the run stopped on an error", cause).pipe(
                Effect.as(
                  failed(
                    Cause.prettyErrors(cause)
                      .map((error) => error.message)
                      .join("; "),
                  ),
                ),
              ),
            ),
          );
          runStart = yield* end(session, runStart, runEnd);
        }
      }).pipe(
        Effect.catchCause((cause) =>
          Effect.logError(
            "the run could not end, so it stays open in pico.db and this session starts no run until recovery",
            cause,
          ),
        ),
        Effect.annotateLogs({ session }),
      );

    const send = (session: SessionId, input: Input) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const { seq, runStart } = yield* store.transaction(
            Effect.gen(function* () {
              const sent = yield* store.send(session, input);
              if (sent.duplicate || (yield* store.hasOpenRun(session)))
                return { seq: sent.seq, runStart: undefined };
              const runStart = yield* store.append(session, "run-start", {});
              return { seq: sent.seq, runStart: runStart.seq };
            }),
          );
          if (runStart === undefined) return seq;
          yield* FiberSet.run(fibers, { startImmediately: false })(
            Effect.updateContext<void, never, never, never>(runsOf(session, runStart), () => core),
          );
          return seq;
        }),
      );

    return { send, cached: cache.cached, evict: cache.evict };
  });

export type Runs = Effect.Success<ReturnType<typeof runs>>;
