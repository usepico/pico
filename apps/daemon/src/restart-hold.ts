import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Latch from "effect/Latch";
import * as Option from "effect/Option";
import type { Caller, Seq, SessionId } from "@pico/plugin-api";

// The supervisor sends SIGTERM at most 1 s after it answers a restart.
export const holdLimit = Duration.seconds(5);
// Shutdown stops the runs as soon as it closes the host.
const closeMargin = Duration.seconds(1);
export const longestHold = Duration.sum(Duration.times(holdLimit, 2), closeMargin);

export interface Asker {
  readonly session: SessionId | undefined;
  readonly reply: Seq;
}

export interface Step {
  readonly session: SessionId | undefined;
  readonly root: Caller | undefined;
}

type Hold =
  | { readonly _tag: "Off" }
  | { readonly _tag: "Until"; readonly at: number }
  | { readonly _tag: "Closing" };

export interface RestartHold {
  readonly requested: <A, E, R>(
    asker: Asker | undefined,
    request: Effect.Effect<A, E, R>,
  ) => Effect.Effect<A, E, R>;
  readonly step: (step: Step) => Effect.Effect<void>;
  readonly reached: Effect.Effect<void>;
}

const reaches = (step: Step, asker: Asker) =>
  (step.session !== undefined && step.session === asker.session) ||
  (step.root?._tag === "Model" && step.root.reply === asker.reply);

export const restartHold: Effect.Effect<RestartHold> = Effect.gen(function* () {
  const settled = yield* Latch.make(true);
  const changed = yield* Latch.make(false);
  const owed = new Map<Asker, "Asked" | "Answered">();
  let hold: Hold = { _tag: "Off" };
  const set = (next: Hold) =>
    Effect.andThen(
      Effect.sync(() => {
        hold = next;
      }),
      changed.release,
    );
  const owe = (change: () => void) =>
    Effect.sync(() => {
      change();
      if (owed.size === 0) settled.openUnsafe();
      else settled.closeUnsafe();
    });
  const lapsing = (after: Duration.Duration) =>
    Effect.flatMap(Clock.currentTimeMillis, (now) =>
      set({ _tag: "Until", at: now + Duration.toMillis(after) }),
    );
  const taken = Effect.suspend(() => (hold._tag === "Closing" ? Effect.void : lapsing(holdLimit)));
  return {
    requested: (asker, request) =>
      asker === undefined
        ? Effect.tap(request, () => taken)
        : Effect.uninterruptibleMask((restore) =>
            Effect.andThen(
              owe(() => owed.set(asker, "Asked")),
              restore(request),
            ).pipe(
              Effect.onExit((exit) =>
                Exit.isSuccess(exit)
                  ? Effect.andThen(
                      owe(() => owed.set(asker, "Answered")),
                      taken,
                    )
                  : owe(() => owed.delete(asker)),
              ),
            ),
          ),
    step: (step) =>
      Effect.gen(function* () {
        yield* owe(() =>
          owed.forEach(
            (state, asker) => state === "Answered" && reaches(step, asker) && owed.delete(asker),
          ),
        );
        while (hold._tag !== "Off") {
          const left =
            hold._tag === "Closing"
              ? Duration.toMillis(closeMargin)
              : hold.at - (yield* Clock.currentTimeMillis);
          if (left <= 0) return;
          yield* Effect.timeoutOption(changed.await, left);
        }
      }),
    reached: Effect.gen(function* () {
      const now = yield* Clock.currentTimeMillis;
      if (owed.size === 0 && (hold._tag === "Off" || (hold._tag === "Until" && hold.at <= now)))
        return;
      yield* set({ _tag: "Closing" });
      const waited = yield* Effect.timeoutOption(settled.await, holdLimit);
      if (Option.isNone(waited))
        yield* Effect.logWarning(
          `waiting for the run that asked for the restart timed out after ${Duration.format(holdLimit)}; closing the host`,
        );
      yield* lapsing(closeMargin);
    }),
  };
});
