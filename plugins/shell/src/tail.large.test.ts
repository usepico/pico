import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { JobsApi } from "@usepico/jobs/api";
import { ShellApi } from "@usepico/shell/api";
import type { JobId } from "@usepico/jobs/api";
import {
  asUi,
  create,
  killedAtEnd,
  polled,
  released,
  S1,
  scriptedModels,
  tempDir,
} from "../test/shell.ts";

interface Item {
  readonly at: number;
  readonly command?: string | undefined;
  readonly lines: ReadonlyArray<string>;
}

const running = (command: string, cwd: string) =>
  Effect.map(Actions.call(ShellApi.actions.run, { command, cwd, session: S1 }), (answer) => {
    if (answer._tag !== "Running") throw new Error("the command ended in the foreground");
    return answer.job;
  });

const watching = (job: JobId) =>
  Effect.gen(function* () {
    const items: Array<Item> = [];
    const stream = yield* Actions.subscribe(ShellApi.actions.tail, { job });
    const fiber = yield* Effect.forkChild(
      Stream.runForEach(stream, (item) =>
        Effect.map(Clock.currentTimeMillis, (at) => {
          items.push({ at, ...item });
        }),
      ),
    );
    return { items, fiber };
  });

describe("pico/shell/tail", () => {
  it.live(
    "streams the last 6 lines of a job's output as a terminal shows them, with the command in the first item, a line written later within 2 seconds, and ends after a last item when the command ends",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const cwd = yield* tempDir;
        yield* killedAtEnd(dir);
        const seen = yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1, cwd);
            const [colour, silent, flood] = yield* Effect.all(
              [
                running(
                  "printf '\\033[31mred\\033[0m\\n'; for i in 10 50 100; do printf \"progress $i%%\\r\"; done; echo; until [ -e go ]; do sleep 0.1; done; echo late; sleep 1",
                  cwd,
                ),
                running("sleep 600", cwd),
                running(
                  "n=0; while :; do echo \"line $n\"; n=$((n + 1)); if [ $((n % 3)) -eq 0 ]; then printf '%5000s\\n' '' | tr ' ' x; fi; done",
                  cwd,
                ),
              ],
              { concurrency: "unbounded" },
            );
            const colourItems = yield* watching(colour);
            const silentItems = yield* watching(silent);
            const floodItems = yield* watching(flood);
            yield* polled(Effect.sync(() => (colourItems.items.length > 0 ? true : undefined)));
            const written = yield* Clock.currentTimeMillis;
            yield* released(cwd);
            const late = yield* polled(
              Effect.sync(() => colourItems.items.find(({ lines }) => lines.includes("late"))),
            );
            yield* Fiber.join(colourItems.fiber);
            yield* Effect.sleep("4 seconds");
            yield* Actions.call(ShellApi.actions.stop, { job: silent });
            yield* Actions.call(ShellApi.actions.stop, { job: flood });
            yield* Fiber.join(floodItems.fiber);
            const gone = yield* Actions.subscribe(ShellApi.actions.tail, { job: colour }).pipe(
              Effect.flatMap(Stream.runCollect),
            );
            const listed = yield* Actions.call(JobsApi.actions.list, { session: S1 });
            return {
              colour: colourItems.items,
              silent: silentItems.items,
              flood: floodItems.items,
              delay: late.at - written,
              gone,
              listed,
            };
          }),
        );
        expect(seen.colour[0]).toMatchObject({
          command: expect.stringContaining("printf '\\033[31mred"),
          lines: ["red", "progress 100%"],
        });
        expect(seen.colour.slice(1).every((item) => item.command === undefined)).toBe(true);
        expect(seen.colour.at(-1)?.lines).toStrictEqual(["red", "progress 100%", "late"]);
        expect(seen.delay).toBeLessThan(2_000);
        expect(seen.silent).toMatchObject([{ command: "sleep 600", lines: [] }]);
        expect(seen.flood.length).toBeGreaterThan(2);
        expect(seen.flood.every((item) => item.lines.some((line) => line.length === 200))).toBe(
          true,
        );
        const span = (seen.flood.at(-1)?.at ?? 0) - (seen.flood[0]?.at ?? 0);
        expect(seen.flood.length).toBeLessThanOrEqual(span / 1000 + 1);
        for (const [at, item] of seen.flood.entries()) {
          expect(item.lines.length).toBeLessThanOrEqual(6);
          expect(item.lines.every((line) => line.length <= 200)).toBe(true);
          const before = seen.flood[at - 1];
          if (before !== undefined) expect(item.at - before.at).toBeGreaterThanOrEqual(900);
        }
        expect(seen.gone).toStrictEqual([]);
        expect(seen.listed.jobs.map(({ state }) => state).toSorted()).toStrictEqual([
          "cancelled",
          "cancelled",
          "done",
        ]);
      }).pipe(Effect.scoped),
    90_000,
  );
});
