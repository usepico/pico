import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { started } from "./own-process.ts";
import { type Client, nth, type PicoOptions, tempDir, world } from "./pico.ts";

export const runs = (...names: ReadonlyArray<string>) =>
  names.flatMap((name) => [`${name} starts`, `${name} ends`]);

export const picoWith = (options: PicoOptions = {}) =>
  Effect.flatMap(world(), ({ quiet, moveTo, now, sql, pico }) =>
    Effect.map(pico(options), (client) => ({
      ...client,
      quiet,
      moveTo,
      now,
      sql,
      // Starts one after another, each once the one before it has asked for its slot.
      line: (group: string, executions: ReadonlyArray<readonly [name: string, more?: object]>) =>
        Effect.forEach(
          executions.entries(),
          ([n, [name, more]]) =>
            Effect.gen(function* () {
              yield* client.hold(`work-${name}`);
              yield* client.start(nth(n + 1), "acme/ci/queued", { name, group, ...more });
              const { slots } = yield* Effect.repeat(
                Effect.tap(client.execution(nth(n + 1)), quiet),
                { until: ({ slots }) => slots.length > 0 },
              );
              if (slots.some((slot) => slot.state === "held")) {
                yield* client.until(`work-${name} starts`);
              }
            }),
          { discard: true },
        ),
    })),
  );

// Starts one after another, each once the one before it has asked for its slot in the group G.
const line = (
  { start, slotted }: Client,
  automation: string,
  names: Readonly<Record<string, object>>,
) =>
  Effect.forEach(
    Object.entries(names).entries(),
    ([n, [name, more]]) =>
      Effect.andThen(
        start(nth(n + 1), automation, { name, group: "G", ...more }),
        slotted(nth(n + 1), n === 0 ? "held" : "waiting"),
      ),
    { discard: true },
  );

// Stops pico while the first of four works in the slot, and starts it again.
export const lineGoesOn = (signal: "SIGKILL" | "SIGTERM") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const first = yield* started(dir);
    yield* first.hold("work-a");
    yield* line(first, "acme/ci/queued", { a: {}, b: {}, c: { priority: 10 }, d: {} });
    yield* first.until("work-a starts");
    yield* first.stop(signal);
    const second = yield* started(dir);
    yield* Effect.sleep("500 millis");
    const found = yield* Effect.forEach([1, 2, 3, 4], (n) => second.execution(nth(n)));
    yield* second.release("work-a");
    for (const n of [1, 2, 3, 4]) expect((yield* second.ended(nth(n))).status).toBe("succeeded");
    expect(found.map(({ slots }) => slots[0]?.state)).toEqual([
      "held",
      "waiting",
      "waiting",
      "waiting",
    ]);
    const did = yield* second.did;
    const again = did.lastIndexOf("work-a starts");
    expect(new Set(did.slice(0, again))).toEqual(new Set(["work-a starts"]));
    expect(did.slice(again)).toEqual(runs("work-a", "work-c", "work-b", "work-d"));
  }).pipe(Effect.scoped);

// Stops pico while one execution runs a step after it gave its slot back, and the next one sleeps in
// the slot, and starts it again.
export const slotOutlastsSleep = (signal: "SIGKILL" | "SIGTERM") =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const first = yield* started(dir);
    yield* first.hold("note-a");
    yield* first.hold("close-b");
    yield* line(first, "acme/ci/merge", { a: {}, b: {} });
    yield* first.start(nth(3), "acme/ci/queued", { name: "c", group: "G" });
    yield* first.slotted(nth(3), "waiting");
    yield* first.until("push-b ends");
    yield* Effect.sleep("500 millis");
    yield* first.stop(signal);
    expect(yield* first.did).not.toContain("run-tests b starts");
    const second = yield* started(dir);
    yield* second.until("close-b starts");
    yield* Effect.sleep("500 millis");
    const [a, b] = yield* Effect.forEach([1, 2], (n) => second.execution(nth(n)));
    yield* second.release("note-a");
    yield* second.release("close-b");
    for (const n of [1, 2, 3]) expect((yield* second.ended(nth(n))).status).toBe("succeeded");
    expect(a).toMatchObject({ status: "running", slots: [] });
    expect(b?.slots).toMatchObject([{ name: "merge", group: "G", state: "held" }]);
    const did = (yield* second.did).filter((each) => !each.startsWith("note"));
    expect(did).toEqual([
      ...runs("push-a"),
      "run-tests a starts",
      "run-tests a ends",
      ...runs("close-a", "push-b"),
      "run-tests b starts",
      "run-tests b ends",
      ...runs("close-b", "work-c"),
    ]);
  }).pipe(Effect.scoped);
