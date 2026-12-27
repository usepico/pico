// Runs the kernel of pico.ts in a process of its own, for tests that kill it: argv holds its
// directory, and each POST to the port it prints is one action call.
import * as BunRuntime from "@effect/platform-bun/BunRuntime";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Logger from "effect/Logger";
import * as Schema from "effect/Schema";
import { booted, CallRequest } from "./pico.ts";

const main = Effect.gen(function* () {
  const { call } = yield* booted(process.argv[2] ?? "");
  const answer = (body: string) =>
    Effect.flatMap(Schema.decodeEffect(CallRequest)(body), ({ action, input }) =>
      call(action, input),
    );
  const run = Effect.runPromiseWith(yield* Effect.context<never>());
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: async (request) => Response.json(await run(answer(await request.text()))),
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  yield* Console.log(`port ${server.port}`);
  return yield* Effect.never;
});

BunRuntime.runMain(main.pipe(Effect.scoped, Effect.provideService(Logger.LogToStderr, true)));
