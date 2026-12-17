import type * as Cause from "effect/Cause";
import * as Clock from "effect/Clock";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import * as Queue from "effect/Queue";
import * as Semaphore from "effect/Semaphore";
import type { KernelProcess } from "./kernel-process.ts";
import { callLimit, type Ended, outputLimit } from "./model-text.ts";
import type { Reply, Request } from "./protocol.ts";

export interface Output {
  readonly output: string;
  readonly cut: number;
  readonly ended: Ended;
}

// Waits for the cell's compute time to run out: the clock stops while a tools.call is in flight.
const computeTimer = (seconds: number, inFlight: () => number, changes: Queue.Queue<void>) =>
  Effect.gen(function* () {
    let left = Duration.toMillis(Duration.seconds(seconds));
    for (;;) {
      if (inFlight() > 0) {
        yield* Queue.take(changes);
        continue;
      }
      const from = yield* Clock.currentTimeMillis;
      const changed = yield* Effect.raceFirst(
        Effect.as(Effect.sleep(Duration.millis(left)), false),
        Effect.as(Queue.take(changes), true),
      );
      if (!changed) return;
      left -= (yield* Clock.currentTimeMillis) - from;
    }
  });

export const runCell = <R>(
  kernel: KernelProcess,
  cell: number,
  code: string,
  seconds: number,
  serve: (request: Request) => Effect.Effect<Reply, never, R>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      let output = "";
      let cut = 0;
      let inFlight = 0;
      const changes = yield* Queue.unbounded<void>();
      const permits = yield* Semaphore.make(callLimit);
      const served = yield* FiberSet.make<void, never>();
      const append = (text: string) => {
        const joined = output + text;
        const excess = Math.max(0, joined.length - outputLimit);
        output = joined.slice(excess);
        cut += excess;
      };
      const moved = (by: number) =>
        Effect.andThen(
          Effect.sync(() => {
            inFlight += by;
          }),
          Queue.offer(changes, undefined),
        );
      const answer = (request: Request) =>
        Effect.flatMap(permits.withPermit(serve(request)), (reply) =>
          Effect.sync(() => kernel.send({ type: "reply", id: request.id, ...reply })),
        ).pipe(Effect.ensuring(moved(-1)));
      const read: Effect.Effect<Ended, Cause.Done, R> = Effect.gen(function* () {
        for (;;) {
          const message = yield* Queue.take(kernel.inbox);
          if (message.type === "out") append(message.text);
          else if (message.type === "done") {
            if (message.cell !== cell) continue;
            kernel.names = message.names;
            return message.ok
              ? { _tag: "Ok", ...(message.value === undefined ? {} : { value: message.value }) }
              : { _tag: "Threw", error: message.error ?? "" };
          } else {
            yield* moved(1);
            yield* FiberSet.run(served, answer(message));
          }
        }
      });
      kernel.send({ type: "cell", cell, code });
      const ended = yield* Effect.raceFirst(
        Effect.catch(read, () =>
          Effect.succeed<Ended>({ _tag: "Exited", ending: kernel.ending() ?? "exited" }),
        ),
        Effect.as(
          computeTimer(seconds, () => inFlight, changes),
          {
            _tag: "TimedOut",
            seconds,
          } satisfies Ended,
        ),
      );
      return { output, cut, ended } satisfies Output;
    }),
  );
