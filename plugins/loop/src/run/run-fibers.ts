import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import type { Seq, SessionId } from "@usepico/transcript/api";
import { type HeldReplies, heldReplies } from "./held-replies.ts";
import type { ResumeGate } from "./resume-gate.ts";

export interface Run {
  readonly session: SessionId;
  readonly start: Seq;
  readonly resume: boolean;
}

interface Driving {
  readonly start: Seq;
  readonly fiber: Fiber.Fiber<void>;
}

type Offer = (run: Run) => Effect.Effect<void>;

type Wake<F> =
  | { readonly _tag: "Run"; readonly run: Run }
  | {
      readonly _tag: "Find";
      readonly session: SessionId;
      readonly resume: Effect.Effect<boolean, never, F>;
    };

export const runFibers = <R, F>(
  drive: (run: Run, offer: Offer, held: HeldReplies) => Effect.Effect<void, never, R>,
  openRunOf: (session: SessionId) => Effect.Effect<Seq | undefined, never, F>,
  gate: ResumeGate,
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.Scope;
    const queue = yield* Queue.unbounded<Wake<F>>();
    const driving = new Map<SessionId, ReadonlyArray<Driving>>();
    const held = heldReplies();

    const offer: Offer = (run) => Effect.asVoid(Queue.offer(queue, { _tag: "Run", run }));

    const find = (
      session: SessionId,
      resume: Effect.Effect<boolean, never, F> = Effect.succeed(false),
    ) => Effect.asVoid(Queue.offer(queue, { _tag: "Find", session, resume }));

    const forget = (run: Run) =>
      Effect.sync(() => {
        const live = (driving.get(run.session) ?? []).filter(({ start }) => start !== run.start);
        if (live.length === 0) driving.delete(run.session);
        else driving.set(run.session, live);
      });

    const start = (run: Run) =>
      Effect.uninterruptible(
        Effect.gen(function* () {
          if (!gate.allows(run.session)) return;
          const live = driving.get(run.session) ?? [];
          const newest = live.at(-1);
          if (newest !== undefined && newest.start >= run.start) return;
          const older = Fiber.interruptAll(live.map(({ fiber }) => fiber));
          const fiber = yield* Effect.forkIn(
            Effect.ensuring(Effect.andThen(older, drive(run, offer, held)), forget(run)),
            scope,
          );
          driving.set(run.session, [...live, { start: run.start, fiber }]);
        }),
      );

    const stop = (session: SessionId, upTo?: Seq) =>
      Effect.suspend(() =>
        Fiber.interruptAll(
          (driving.get(session) ?? [])
            .filter(({ start }) => upTo === undefined || start <= upTo)
            .map(({ fiber }) => fiber),
        ),
      );

    const wake = (woken: Wake<F>) =>
      woken._tag === "Run"
        ? start(woken.run)
        : Effect.flatMap(woken.resume, (resume) =>
            Effect.flatMap(openRunOf(woken.session), (open) =>
              open === undefined
                ? Effect.void
                : start({ session: woken.session, start: open, resume }),
            ),
          );

    return {
      offer,
      find,
      start,
      supervise: Effect.forever(Effect.flatMap(Queue.take(queue), wake)),
      stop,
      held,
    };
  });
