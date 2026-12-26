import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { started } from "./own-process.ts";
import { nth, tempDir } from "./pico.ts";

// Interrupts an execution, stops pico while the child that undoes its step sleeps, and starts it again.
export const undoSleepsOn = (signal: "SIGKILL" | "SIGTERM") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const first = yield* started(dir);
    yield* first.hold("watch");
    yield* first.start(nth(1), "acme/ci/unwind", { name: "3" });
    yield* first.until("watch starts");
    yield* first.interrupt(nth(1));
    yield* first.until("lie-down ends");
    yield* Effect.sleep("500 millis");
    yield* first.stop(signal);
    const second = yield* started(dir);
    const parent = yield* second.ended(nth(1));
    const child = yield* second.ended(yield* second.childOf(nth(1)));
    expect(child.status).toBe("succeeded");
    expect(parent).toMatchObject({ status: "interrupted", error: null });
    const lines = yield* second.did;
    for (const step of ["lie-down", "wake-up", "tidy"])
      expect(lines.filter((line) => line === `${step} ends`)).toHaveLength(1);
  }).pipe(Effect.scoped);
