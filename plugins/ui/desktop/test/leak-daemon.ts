// Starts the daemon the way a desktop test does, then prints "ready" and waits to be killed by
// daemon-owner.large.test.ts.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { startDaemon } from "./pico.ts";

const [release, home, env] = process.argv.slice(2);
if (release === undefined || home === undefined || env === undefined)
  throw new Error("usage: leak-daemon.ts <release> <home> <env as JSON>");

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const parsed = yield* Schema.decodeEffect(
        Schema.fromJsonString(Schema.Record(Schema.String, Schema.String)),
      )(env).pipe(Effect.orDie);
      yield* startDaemon({ release, home, env: parsed });
      process.stdout.write("ready\n");
      return yield* Effect.never;
    }),
  ),
);
