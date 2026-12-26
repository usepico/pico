// A pico in a process of its own, whose session starts acme/ci/check and which kills itself on the way:
// argv holds its directory and the kill point.
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { kill, killedAt, KillPoint } from "./kill-points.ts";
import { create, hold, livePico, say, testing } from "./pico.ts";

const main = Effect.gen(function* () {
  const [, , dir = "", given] = process.argv;
  const point = yield* Schema.decodeUnknownEffect(KillPoint)(given);
  const running = point === "while the execution runs";
  if (running) yield* hold(dir);
  return yield* livePico(
    dir,
    Effect.gen(function* () {
      yield* create();
      yield* say('automation_start {"automation":"acme/ci/check","payload":{"repo":"pico"}}');
      if (running) {
        yield* testing(dir, "pico");
        return yield* kill;
      }
      return yield* Effect.never;
    }),
    killedAt(point),
  );
});

BunRuntime.runMain(Effect.scoped(main));
