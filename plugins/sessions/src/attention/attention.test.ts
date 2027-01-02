import { isDeepStrictEqual } from "node:util";
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { Attention, SessionsApi } from "@usepico/sessions/api";
import {
  answer,
  archive,
  asUi,
  create,
  I2,
  I3,
  R1,
  R2,
  scriptedModels,
  spawnDirectly,
  started,
  tempDir,
  text,
} from "../../test/sessions.ts";

type Item = typeof Attention.Type;
type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];

const R3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
const run = { kind: "run-start", data: {} } as const;
const waits = { kind: "run-end", data: { _tag: "WaitingForUser" } } as const;
const done = { kind: "run-end", data: { _tag: "Done" } } as const;
const asks = (about?: string) =>
  ({ kind: "wait-for-user", data: about === undefined ? {} : { about } }) as const;
const notice = (id: typeof I2) =>
  ({ kind: "input", key: id, data: { from: "acme/jobs", text: "n", notice: true } }) as const;
const answered = (id: typeof I2) =>
  ({ kind: "input", key: id, data: { from: "pico/ui", text: "ok" } }) as const;

const put = (session: SessionId, ...entries: [NewEntry, ...Array<NewEntry>]) =>
  Actions.call(TranscriptApi.actions.write, { session, entries });

const lastAt = (session: SessionId) =>
  Effect.map(
    Actions.call(TranscriptApi.actions.read, { session, order: "desc", limit: 1 }),
    ({ entries }) => entries[0]?.at ?? 0,
  );

const quiet = Effect.repeat(Effect.yieldNow, { times: 300 });

// The items of a subscription: next waits until an item that matches wanted, count is how many came.
const watching = Effect.gen(function* () {
  const items = yield* Queue.unbounded<Item>();
  let latest: Item | undefined;
  let count = 0;
  yield* (yield* Actions.subscribe(SessionsApi.actions.attention, {})).pipe(
    Stream.runForEach((item) => {
      latest = item;
      count += 1;
      return Queue.offer(items, item);
    }),
    Effect.forkScoped,
  );
  const until = (wanted: (item: Item) => boolean) =>
    Effect.gen(function* () {
      while (latest === undefined || !wanted(latest)) yield* Queue.take(items);
      return yield* Effect.fromNullishOr(latest);
    }).pipe(Effect.orDie);
  return { until, count: () => count, latest: () => latest };
});

const rows = (item: Item) => item.waiting.map(({ session }) => session);

describe("pico/sessions/attention", () => {
  it.effect(
    "starts at nothing, counts a root session while its run is open, and lists a session that asked with the time its run ended and what it asked, oldest first, until the user answers",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item, latest } = yield* watching;
            const first = yield* item(() => true);
            yield* started(R1, dir);
            const running = yield* item(({ running }) => running === 1);
            yield* answer(models, R1, text("ok"));
            const idle = yield* item(({ running }) => running === 0);
            yield* TestClock.adjust("1 hour");
            yield* put(R1, run, asks("Publish 2026.1231.1 to npm?"), waits);
            const sinceR1 = yield* lastAt(R1);
            const one = yield* item(({ waiting }) => waiting.length === 1);
            yield* create(R2, dir);
            yield* TestClock.adjust("1 hour");
            yield* put(R2, run, asks(), waits);
            const sinceR2 = yield* lastAt(R2);
            const two = yield* item(({ waiting }) => waiting.length === 2);
            yield* put(R1, answered(I3));
            const left = yield* item(({ waiting }) => waiting.length === 1);
            return { first, running, idle, one, sinceR1, two, sinceR2, left, latest: latest() };
          }),
        );
        expect(seen.first).toStrictEqual({ running: 0, waiting: [] });
        expect(seen.running).toStrictEqual({ running: 1, waiting: [] });
        expect(seen.idle).toStrictEqual({ running: 0, waiting: [] });
        expect(seen.one).toStrictEqual({
          running: 0,
          waiting: [{ session: R1, since: seen.sinceR1, about: "Publish 2026.1231.1 to npm?" }],
        });
        expect(seen.two.waiting).toStrictEqual([
          { session: R1, since: seen.sinceR1, about: "Publish 2026.1231.1 to npm?" },
          { session: R2, since: seen.sinceR2, about: null },
        ]);
        expect(seen.left.waiting).toStrictEqual([
          { session: R2, since: seen.sinceR2, about: null },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "orders waits that began at the same time by session, and leaves a row as it was while a notice runs in its session",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item } = yield* watching;
            for (const session of [R2, R1]) yield* create(session, dir);
            yield* put(R2, run, asks("b"), waits);
            yield* put(R1, run, asks("a"), waits);
            const both = yield* item(({ waiting }) => waiting.length === 2);
            yield* TestClock.adjust("1 hour");
            yield* put(R1, notice(I2), run);
            const noticeRuns = yield* item(({ running }) => running === 1);
            yield* TestClock.adjust("1 hour");
            yield* put(R1, done);
            const noticeEnded = yield* item(({ running }) => running === 0);
            return { both, noticeRuns, noticeEnded };
          }),
        );
        expect(rows(seen.both)).toStrictEqual([R1, R2]);
        expect(seen.both.waiting[0]?.since).toBe(seen.both.waiting[1]?.since);
        expect(seen.noticeRuns).toStrictEqual({ running: 1, waiting: seen.both.waiting });
        expect(seen.noticeEnded).toStrictEqual({ running: 0, waiting: seen.both.waiting });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "drops the row of an archived session and brings it back when it is unarchived, and drops it for good when the session is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item } = yield* watching;
            yield* create(R1, dir);
            yield* put(R1, run, asks("Which branch?"), waits);
            const asked = yield* item(({ waiting }) => waiting.length === 1);
            yield* archive(R1);
            const archived = yield* item(({ waiting }) => waiting.length === 0);
            yield* Actions.call(LoopApi.actions.archive, { session: R1, archived: false });
            const back = yield* item(({ waiting }) => waiting.length === 1);
            yield* archive(R1);
            yield* item(({ waiting }) => waiting.length === 0);
            yield* Actions.call(LoopApi.actions.delete, { session: R1 });
            yield* quiet;
            return { asked, archived, back, after: yield* item(() => true) };
          }),
        );
        expect(seen.archived).toStrictEqual({ running: 0, waiting: [] });
        expect(seen.back).toStrictEqual(seen.asked);
        expect(seen.after).toStrictEqual({ running: 0, waiting: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves both numbers as they were while a child session runs, waits and is answered, also one of a child, and for a child that is deleted",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item, count, latest } = yield* watching;
            yield* started(R1, dir);
            yield* item(({ running }) => running === 1);
            const before = count();
            const response = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            const child = response._tag === "Spawned" ? response.session : R3;
            const grandchild = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: child });
            yield* answer(models, child, text("ok"));
            yield* put(child, run, asks("Child question?"), waits);
            yield* quiet;
            yield* put(child, answered(I2));
            yield* quiet;
            yield* put(
              grandchild._tag === "Spawned" ? grandchild.session : R3,
              run,
              asks("Grandchild?"),
              waits,
            );
            yield* quiet;
            yield* archive(child);
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: child });
            yield* quiet;
            return { before, after: count(), latest: latest(), deleted };
          }),
        );
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.after).toBe(seen.before);
        expect(seen.latest).toStrictEqual({ running: 1, waiting: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not count a child that runs when its parent is deleted, in an item a slow reader reads after the delete",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const gate = yield* Deferred.make<void>();
            const got: Array<Item> = [];
            yield* (yield* Actions.subscribe(SessionsApi.actions.attention, {})).pipe(
              Stream.runForEach((item) =>
                Effect.suspend(() => {
                  got.push(item);
                  return got.length === 1 ? Deferred.await(gate) : Effect.void;
                }),
              ),
              Effect.forkScoped,
            );
            yield* Effect.repeat(Effect.yieldNow, { until: () => got.length === 1 });
            yield* started(R1, dir);
            yield* quiet;
            const response = yield* spawnDirectly({ prompt: "Say ok", cwd: dir, session: R1 });
            const child = response._tag === "Spawned" ? response.session : R3;
            yield* answer(models, child, text("ok"));
            yield* put(child, run);
            yield* quiet;
            yield* archive(R1);
            const deleted = yield* Actions.call(LoopApi.actions.delete, { session: R1 });
            yield* Deferred.succeed(gate, undefined);
            yield* quiet;
            return { got, deleted };
          }),
        );
        expect(seen.deleted).toStrictEqual({ _tag: "Deleted" });
        expect(seen.got.map(({ running }) => running)).toStrictEqual([0, 1, 0]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends no item for an entry that leaves the value as it was, and a reader that connects late gets the current value at once",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item, count } = yield* watching;
            yield* create(R1, dir);
            yield* put(R1, run);
            yield* item(({ running }) => running === 1);
            yield* quiet;
            const before = count();
            yield* TestClock.adjust("1 hour");
            yield* put(R1, answered(I2));
            yield* quiet;
            const late = yield* watching;
            return { before, after: count(), late: yield* late.until(() => true) };
          }),
        );
        expect(seen.after).toBe(seen.before);
        expect(seen.late).toStrictEqual({ running: 1, waiting: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never sends two equal items in a row to a reader that holds an item while the value changes and changes back",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const seen = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const gate = yield* Deferred.make<void>();
            const got: Array<Item> = [];
            yield* (yield* Actions.subscribe(SessionsApi.actions.attention, {})).pipe(
              Stream.runForEach((item) =>
                Effect.suspend(() => {
                  got.push(item);
                  return got.length === 1 ? Deferred.await(gate) : Effect.void;
                }),
              ),
              Effect.forkScoped,
            );
            yield* Effect.repeat(Effect.yieldNow, { until: () => got.length === 1 });
            yield* create(R1, dir);
            for (let cycle = 0; cycle < 3; cycle += 1) {
              yield* put(R1, run);
              yield* quiet;
              yield* put(R1, done);
              yield* quiet;
            }
            yield* Deferred.succeed(gate, undefined);
            yield* quiet;
            return got;
          }),
        );
        expect(seen[0]).toStrictEqual({ running: 0, waiting: [] });
        expect(seen.some(({ running }) => running === 1)).toBe(true);
        expect(seen.at(-1)).toStrictEqual({ running: 0, waiting: [] });
        expect(
          seen.filter((item, i) => i > 0 && isDeepStrictEqual(item, seen[i - 1])),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("gives the same rows with the same since after pico restarts", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const before = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          const { until: item } = yield* watching;
          yield* create(R1, dir);
          yield* TestClock.adjust("1 hour");
          yield* put(R1, run, asks("Which branch?"), waits);
          return yield* item(({ waiting }) => waiting.length === 1);
        }),
      );
      const after = yield* asUi(
        dir,
        yield* scriptedModels,
        Effect.gen(function* () {
          const { until: item } = yield* watching;
          return yield* item(() => true);
        }),
      );
      expect(after).toStrictEqual(before);
      expect(after.waiting).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "counts an open run as running in a normal start, leaves a held one out until a message goes on with it, and counts it then",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* asUi(
          dir,
          yield* scriptedModels,
          Effect.gen(function* () {
            const { until: item } = yield* watching;
            yield* create(R1, dir);
            yield* put(R1, run);
            yield* item(({ running }) => running === 1);
          }),
        );
        const holder = Plugin.define(Plugin.api("acme/holder", {}), {
          requires: [LoopApi],
          setup: () =>
            Effect.as(
              Hooks.on(LoopApi.hooks["resume-runs"], () => Effect.succeed({ resume: false }), {
                stage: "extend",
              }),
              {},
            ),
        });
        const models = yield* scriptedModels;
        const held = yield* asUi(
          dir,
          models,
          Effect.gen(function* () {
            const { until: item, latest } = yield* watching;
            yield* item(() => true);
            yield* quiet;
            const before = latest();
            yield* Actions.call(LoopApi.actions.send, { session: R1, id: I2, text: "go on" });
            yield* item(({ running }) => running === 1);
            return { before, after: latest() };
          }),
          { more: [holder] },
        );
        expect(held.before).toStrictEqual({ running: 0, waiting: [] });
        expect(held.after).toStrictEqual({ running: 1, waiting: [] });
      }).pipe(Effect.scoped),
  );
});
