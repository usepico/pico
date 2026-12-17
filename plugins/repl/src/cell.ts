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

// The kernel beats every 100 ms while a tools.call runs and its event loop is free.
const beatGap = 300;

type Signal = "moved" | "beat";

// Waits for the cell's compute time to run out. Time counts unless a tools.call is in flight and
// the kernel beat within beatGap, so a cell that spins beside a call it never awaits still times out.
const computeTimer = (seconds: number, inFlight: () => number, signals: Queue.Queue<Signal>) =>
  Effect.gen(function* () {
    let left = Duration.toMillis(Duration.seconds(seconds));
    let beat = Number.NEGATIVE_INFINITY;
    for (;;) {
      const from = yield* Clock.currentTimeMillis;
      const waiting = inFlight() > 0 && from - beat < beatGap;
      const signal = yield* Effect.raceFirst(
        Effect.as(
          Effect.sleep(Duration.millis(waiting ? beat + beatGap - from : left)),
          "slept" as const,
        ),
        Queue.take(signals),
      );
      const to = yield* Clock.currentTimeMillis;
      if (signal === "beat") beat = to;
      if (waiting) continue;
      left -= to - from;
      if (signal === "slept") return;
    }
  });

export const runCell = <R>(
  kernel: KernelProcess,
  cell: number,
  code: string,
  seconds: number,
  serve: (request: Request) => Effect.Effect<Reply, never, R>,
  stop: Effect.Effect<void>,
) =>
  Effect.scoped(
    Effect.gen(function* () {
      let inFlight = 0;
      let value: string | undefined;
      let ended: Ended | undefined;
      const signals = yield* Queue.unbounded<Signal>();
      const permits = yield* Semaphore.make(callLimit);
      const served = yield* FiberSet.make<void, never>();
      // Runs before the scope waits for the tool calls it serves, which may ignore interruption.
      yield* Effect.addFinalizer(() =>
        ended?._tag === "Ok" || ended?._tag === "Threw" ? Effect.void : stop,
      );
      const moved = (by: number) =>
        Effect.andThen(
          Effect.sync(() => {
            inFlight += by;
          }),
          Queue.offer(signals, "moved"),
        );
      const answer = (request: Request) =>
        Effect.flatMap(permits.withPermit(serve(request)), (reply) =>
          Effect.sync(() => kernel.send({ type: "reply", id: request.id, ...reply })),
        ).pipe(Effect.ensuring(moved(-1)));
      const read: Effect.Effect<Ended, Cause.Done, R> = Effect.gen(function* () {
        for (;;) {
          const message = yield* Queue.take(kernel.inbox);
          if (message.type === "beat") yield* Queue.offer(signals, "beat");
          else if (message.type === "done") {
            if (message.cell !== cell) continue;
            kernel.names = message.names;
            value = message.value;
            return message.ok ? { _tag: "Ok" } : { _tag: "Threw" };
          } else {
            yield* moved(1);
            yield* FiberSet.run(served, answer(message));
          }
        }
      });
      kernel.send({ type: "cell", cell, code });
      ended = yield* Effect.raceFirst(
        Effect.catch(read, () =>
          Effect.succeed<Ended>({ _tag: "Exited", ending: kernel.ending() ?? "exited" }),
        ),
        Effect.as(
          computeTimer(seconds, () => inFlight, signals),
          {
            _tag: "TimedOut",
            seconds,
          } satisfies Ended,
        ),
      );
      const printed = kernel.takePrinted();
      const joined =
        value === undefined
          ? printed.text
          : printed.text === "" || printed.text.endsWith("\n")
            ? printed.text + value
            : `${printed.text}\n${value}`;
      const excess = Math.max(0, joined.length - outputLimit);
      return { output: joined.slice(excess), cut: printed.cut + excess, ended } satisfies Output;
    }),
  );
