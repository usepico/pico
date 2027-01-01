// @effect-diagnostics nodeBuiltinImport:off
import { mkdtempSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Logger from "effect/Logger";
import { EffectHostScheduler } from "@anomaly/tear/host/effect";
import { assert, choice, host, test } from "@anomaly/tear/mbt";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import {
  asUi,
  I2,
  nextRequest,
  readAll,
  reply,
  S1,
  scriptedModels,
  started,
  text,
} from "./loop.ts";

type Snapshot = { readonly runs: ReadonlyArray<string> };

// The first request of the first run gets no answer, so only the interrupt can end that run. Every
// later request gets one.
const interruptWhileSending = (dir: string, logs: Array<string>) =>
  Effect.gen(function* () {
    const models = yield* scriptedModels;
    return yield* asUi(
      models,
      Effect.gen(function* () {
        yield* started;
        yield* nextRequest(models);
        yield* Effect.forkScoped(
          Effect.forever(
            Effect.flatMap(nextRequest(models), (request) => reply(request, text("ok"))),
          ),
        );
        const interrupt = yield* Effect.forkScoped(
          Actions.call(LoopApi.actions.interrupt, { session: S1 }),
        );
        const send = yield* Effect.forkScoped(
          Actions.call(LoopApi.actions.send, { session: S1, id: I2, text: "next" }),
        );
        yield* Fiber.join(interrupt);
        yield* Fiber.join(send);
        yield* Effect.sleep("5 seconds");
        const runs = (yield* readAll(S1)).flatMap((entry) => {
          if (entry.kind === "run-start") return ["start"];
          return entry.kind === "run-end" ? [(entry.data as { _tag: string })._tag] : [];
        });
        return { runs };
      }),
      { dir },
    );
  }).pipe(
    Effect.scoped,
    Effect.provide(
      Logger.layer([
        Logger.make(({ logLevel, message, cause }) => {
          if (logLevel === "Info" || logLevel === "Debug" || logLevel === "Trace") return;
          logs.push(
            `${logLevel} ${String(message)} ${cause.reasons.length === 0 ? "" : Cause.pretty(cause)}`,
          );
        }),
      ]),
    ),
  );

class Trial {
  readonly scheduler = new EffectHostScheduler();
  readonly dir = mkdtempSync(join(tmpdir(), "pico-tear-"));
  readonly logs: Array<string> = [];
  snapshot: Snapshot = { runs: [] };
}

const loop = host<Trial, "interrupt-while-sending", void, Snapshot>({
  open: () => new Trial(),
  act: async (trial) => {
    try {
      trial.snapshot = await trial.scheduler.run(
        interruptWhileSending(trial.dir, trial.logs).pipe(Effect.orDie),
      );
    } catch (error) {
      throw new Error(`${String(error)}\nLogged during the trial:\n${trial.logs.join("\n")}`, {
        cause: error,
      });
    }
  },
  observe: (trial) => trial.snapshot,
  scheduler: (trial) => trial.scheduler,
  close: (trial) => rmSync(trial.dir, { recursive: true, force: true }),
});

export default test({
  id: "interrupt-vs-send",
  maxSteps: 1,
  hosts: { loop },
  cover: { "a send starts a second run": 5 },
  choices: () => [choice("interrupt-while-sending" as const)],
  act: (world, action) => {
    world.hosts.loop.send(action);
  },
  check: (world) => {
    if (world.step === 0) return;
    const { runs } = world.snapshots.loop;
    const starts = runs.filter((run) => run === "start").length;
    assert(starts === runs.length - starts, "every run ends", runs.join(" "));
    assert(
      runs.join(" ") === "start Interrupted" || runs.join(" ") === "start Interrupted start Done",
      "a run that starts after the interrupt ends Done",
      runs.join(" "),
    );
    if (starts > 1) world.collect("a send starts a second run");
  },
});
