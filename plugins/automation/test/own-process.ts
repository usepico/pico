import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Outcome } from "@usepico/kernel-api";
import { type Call, CallRequest, clientOf } from "./pico.ts";

const answer = Schema.decodeUnknownPromise(Outcome);

// For a test that waits on real processes and a real clock, which a busy machine slows down.
export const ownProcess = { timeout: 20_000 };

// pico in a process of its own on dir, which a test may kill and start again on the same dir.
export const started = (dir: string) =>
  Effect.gen(function* () {
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn([process.execPath, `${import.meta.dirname}/host.ts`, dir], {
          stdin: "ignore",
          stdout: "pipe",
          stderr: "pipe",
        }),
      ),
      (child) =>
        Effect.promise(() => {
          child.kill("SIGKILL");
          return child.exited;
        }),
    );
    const log = new Response(child.stderr).text();
    const { value } = yield* Effect.promise(() => child.stdout.getReader().read());
    const port = /^port (\d+)$/mu.exec(new TextDecoder().decode(value))?.[1];
    if (port === undefined) return yield* Effect.die(new Error(yield* Effect.promise(() => log)));
    const call: Call = (action, input) =>
      Effect.flatMap(Effect.orDie(Schema.encodeEffect(CallRequest)({ action, input })), (body) =>
        Effect.promise(async () => {
          const response = await Bun.fetch(`http://127.0.0.1:${port}`, { method: "POST", body });
          return answer(await response.json());
        }),
      );
    // Answers how long the process took to end.
    const stop = (signal: "SIGKILL" | "SIGTERM") =>
      Effect.gen(function* () {
        const from = yield* Clock.currentTimeMillis;
        child.kill(signal);
        yield* Effect.promise(() => child.exited);
        return (yield* Clock.currentTimeMillis) - from;
      });
    return {
      ...clientOf(dir, call, Effect.sleep("10 millis")),
      stop,
      log: Effect.promise(() => log),
    };
  });
