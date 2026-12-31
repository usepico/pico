// Starts pico in a temporary home the way a lifecycle test does, prints "<launcher pid> <daemon pid> <home>",
// and waits to be killed by owner.large.test.ts.
import * as Effect from "effect/Effect";
import { built, homeWith } from "./lifecycle-process.ts";

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const { home, run, status } = yield* homeWith(built);
      if ((yield* run(["start"])).code !== 0) throw new Error("usepico start failed");
      const launcher = status().launcher;
      process.stdout.write(`${launcher?.pid} ${launcher?.daemon?.pid} ${home}\n`);
      return yield* Effect.never;
    }),
  ),
);
