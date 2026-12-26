import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { started } from "./own-process.ts";
import { nth, tempDir } from "./pico.ts";

// Ends 12 executions, stops pico while the 13th runs its step run-tests, and starts it again.
export const cutStepRunsAgain = (signal: "SIGKILL" | "SIGTERM") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const first = yield* started(dir);
    for (let n = 1; n <= 12; n++) {
      yield* first.start(nth(n), "acme/ci/check", { repo: `r${n}` });
      yield* first.ended(nth(n));
    }
    yield* first.hold("run-tests");
    yield* first.start(nth(13), "acme/ci/check", { repo: "r13" });
    yield* first.until("run-tests head-of-r13 starts");
    yield* first.stop(signal);
    const second = yield* started(dir);
    const found = yield* second.execution(nth(13));
    yield* second.release("run-tests");
    const ended = yield* second.ended(nth(13));
    const lines = yield* second.did;
    expect(found.status).toBe("running");
    expect(ended).toMatchObject({
      status: "succeeded",
      result: { head: "head-of-r13", tests: "green" },
    });
    expect(lines.filter((line) => line === "run-tests head-of-r13 starts")).toHaveLength(2);
    expect(lines.filter((line) => line === "head r13 for acme/ci")).toHaveLength(1);
  }).pipe(Effect.scoped);
