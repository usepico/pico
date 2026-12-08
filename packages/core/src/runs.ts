import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import type {
  ActionSpec,
  Caller,
  CallPart,
  Context,
  ModelRef,
  RunEnd,
  SessionId,
} from "@pico/plugin-api";
import type { ActionsState } from "./actions.ts";
import { callsOf } from "./core-apply.ts";
import { failure } from "./invoke.ts";
import { callByName } from "./named-call.ts";
import { offeredActions } from "./offered-actions.ts";
import { CurrentRun, RunClosed, type RunRef, sameRun, stillOpen, whileOpen } from "./open-run.ts";
import { callProvider } from "./providers.ts";
import { resultText } from "./result-text.ts";
import { resume } from "./recovery.ts";
import { retryOf } from "./retry.ts";
import { hasWaitingInput, unansweredCalls } from "./run-entries.ts";
import { runFibers } from "./run-fibers.ts";
import type { Input } from "./rows.ts";
import { contextBuilder } from "./session-context.ts";
import { sessionCache } from "./session-cache.ts";
import { withinReach } from "./stop-reach.ts";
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

const closedOnly = (cause: Cause.Cause<unknown>): boolean =>
  Option.exists(Cause.findErrorOption(cause), (error) => error instanceof RunClosed);

export const runs = (
  store: Store["Service"],
  state: Pick<ActionsState, "registry" | "startup" | "concluding">,
) =>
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
    const fibers = yield* runFibers;
    const open = stillOpen(store);
    const guarded = whileOpen(store);
    const reach = withinReach(store);

    const answer = (run: RunRef, part: CallPart, by: Caller, offered: ReadonlyArray<ActionSpec>) =>
      Effect.andThen(
        open(run),
        callByName(state, { run, part, by }, offered, (outcome) =>
          guarded(
            run,
            store.append(run.session, "action-result", { _tag: "Direct", call: part.id, outcome }),
          ),
        ),
      );

    const loop = (run: RunRef) =>
      Effect.gen(function* () {
        const { session } = run;
        const { providers } = yield* prepared;
        while (true) {
          yield* open(run);
          const step = yield* cache.use(session, ({ built: sent, through }) =>
            Effect.gen(function* () {
              const { context } = sent;
              if (!hasModel(context)) return ended("no model selected");
              const provider = providers.get(context.model.provider);
              if (provider === undefined)
                return ended(`no provider named ${context.model.provider} is registered`);
              yield* open(run);
              const result = yield* callProvider(provider, context);
              const entry = yield* guarded(
                run,
                store.append(session, "model-result", {
                  ...result,
                  model: context.model,
                  seen: sent.lastSeq,
                }),
              );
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
          for (const part of calls) yield* answer(run, part, by, context.actions);
        }
      });

    const resumeRun = resume(store, state.registry, {
      guarded,
      held: (session) => cache.use(session, ({ built }) => Effect.succeed(built)),
      answer,
      loop,
    });

    const close = (run: RunRef, runEnd: RunEnd) =>
      Effect.gen(function* () {
        const tail = yield* store.fromLastModelResult(run.session, run.runStart);
        for (const part of unansweredCalls(tail))
          yield* store.append(run.session, "action-result", {
            _tag: "Direct",
            call: part.id,
            outcome: failure("interrupted", "the run ended before this call's result was written"),
          });
        yield* store.append(run.session, "run-end", runEnd);
      });

    const startRun = (run: RunRef) => fibers.start(run, lifetime(run, loop));

    const end = (run: RunRef, runEnd: RunEnd) =>
      guarded(
        run,
        Effect.gen(function* () {
          yield* close(run, runEnd);
          if (!hasWaitingInput(run.runStart, yield* store.runMarks(run.session, run.runStart)))
            return;
          const next = yield* store.append(run.session, "run-start", {});
          yield* startRun({ session: run.session, runStart: next.seq });
        }),
      );

    const lifetime = <E>(
      run: RunRef,
      body: (run: RunRef) => Effect.Effect<RunEnd, E>,
    ): Effect.Effect<void> =>
      Effect.gen(function* () {
        const runEnd = yield* body(run).pipe(
          Effect.catchCauseIf(
            (cause) => !closedOnly(cause),
            (cause) =>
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
        yield* end(run, runEnd);
      }).pipe(
        Effect.catchTag("RunClosed", () =>
          Effect.logDebug("the run stops: it is closed in pico.db"),
        ),
        Effect.catchCause((cause) =>
          Effect.logError(
            "the run could not end; it stays open in pico.db until an interrupt closes it or recovery resumes it",
            cause,
          ),
        ),
        Effect.annotateLogs({ session: run.session }),
        Effect.provideService(CurrentRun, run),
        (effect) => Effect.updateContext<void, never, never, never>(effect, () => core),
      );

    const send = (session: SessionId, input: Input) =>
      store.transaction(
        Effect.gen(function* () {
          const sent = yield* store.send(session, input);
          if (sent.duplicate || (yield* store.openRun(session)) !== undefined) return sent.seq;
          const runStart = yield* store.append(session, "run-start", {});
          yield* startRun({ session, runStart: runStart.seq });
          return sent.seq;
        }),
      );

    const interrupt = (session: SessionId, options: { readonly children: boolean }) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const closed = yield* store.transaction(
            Effect.gen(function* () {
              yield* reach(session);
              const sessions = options.children ? yield* store.subtree(session) : [session];
              const closed: Array<RunRef> = [];
              for (const target of sessions) {
                const runStart = yield* store.openRun(target);
                if (runStart === undefined) continue;
                const run = { session: target, runStart };
                yield* close(run, { _tag: "Interrupted" });
                closed.push(run);
              }
              return closed;
            }),
          );
          yield* fibers.stop(yield* fibers.of((run) => closed.some((each) => sameRun(run, each))));
        }),
      );

    const remove = (session: SessionId) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          const targets = yield* store.transaction(
            Effect.gen(function* () {
              yield* reach(session);
              const deleted = new Set(yield* store.deleteSession(session));
              yield* cache.evict([...deleted]);
              return yield* fibers.of((run) => deleted.has(run.session));
            }),
          );
          yield* fibers.stop(targets);
        }),
      );

    const recovery = store.transaction(
      Effect.gen(function* () {
        for (const session of yield* store.sessionIds) {
          const runStart = yield* store.openRun(session);
          if (runStart === undefined) continue;
          const run = { session, runStart };
          yield* fibers.start(run, lifetime(run, resumeRun));
        }
      }),
    );

    return { send, interrupt, remove, recovery, cached: cache.cached, evict: cache.evict };
  });

export type Runs = Effect.Success<ReturnType<typeof runs>>;
