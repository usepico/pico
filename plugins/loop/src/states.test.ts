import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import * as Deferred from "effect/Deferred";
import { Actions, Hooks } from "@usepico/kernel-api";
import { transcript } from "@usepico/transcript";
import { SessionId, TranscriptApi } from "@usepico/transcript/api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { ToolCallId, ToolName } from "@usepico/models/api";
import {
  answer,
  asUi,
  fable,
  I1,
  I2,
  I3,
  nextRequest,
  type ReplyOutput,
  replyWith,
  runEnds,
  S1,
  S2,
  scriptedModels,
  started,
  tempDir,
  text,
  until,
} from "../test/loop.ts";

const S3 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TT");
const S4 = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TV");

const { archive, create, interrupt, notify, send } = LoopApi.actions;
const waitForUser = LoopApi.actions["wait-for-user"];

type NewEntry = (typeof TranscriptApi.actions.write.input.Type)["entries"][number];
type Row = (typeof LoopApi.actions.states.output.Type)[number];

const asker = () =>
  Hooks.on(
    LoopApi.hooks["tool-call"],
    (value) =>
      Effect.gen(function* () {
        yield* Actions.call(waitForUser, { session: value.session });
        return { ...value, result: { failed: false, text: "Asked." } };
      }),
    { stage: "extend" },
  );

const ask = replyWith([
  { type: "call", id: ToolCallId.make("c1"), name: ToolName.make("asker"), input: {} },
]);

const rejected: ReplyOutput = {
  _tag: "Error",
  model: fable,
  error: { _tag: "Rejected", message: "bad request" },
};

// The lists of a subscription to states: row waits until the newest list holds a row of session that
// matches wanted, and gone until it holds none.
const watching = Effect.gen(function* () {
  let latest: ReadonlyArray<Row> = [];
  let count = 0;
  const lists = yield* Queue.unbounded<ReadonlyArray<Row>>();
  yield* (yield* Actions.subscribe(LoopApi.actions.states, {})).pipe(
    Stream.runForEach((list) => {
      latest = list;
      count += 1;
      return Queue.offer(lists, list);
    }),
    Effect.forkScoped,
  );
  const matches = (session: Row["session"], wanted: Partial<Row>) =>
    latest.find(
      (each) =>
        each.session === session &&
        Object.entries(wanted).every(
          ([key, value]) => JSON.stringify(each[key as keyof Row]) === JSON.stringify(value),
        ),
    );
  const row = (session: Row["session"], wanted: Partial<Row>) =>
    Effect.gen(function* () {
      while (matches(session, wanted) === undefined) yield* Queue.take(lists);
      return yield* Effect.fromNullishOr(matches(session, wanted));
    }).pipe(Effect.orDie);
  const current = (session: Row["session"]) => latest.find((each) => each.session === session);
  const gone = (session: Row["session"]) =>
    Effect.gen(function* () {
      while (latest.some((each) => each.session === session)) yield* Queue.take(lists);
    });
  return { row, gone, current, count: () => count };
});

const none = {
  running: false,
  needsUser: false,
  archived: false,
  end: null,
  lastMessage: null,
} as const;

describe("pico/loop/states", () => {
  it.effect(
    "follows a session from its start through each run, its question, the notice that runs while the user has not answered, the answer, a failure, an interrupt and an archive, and drops it when deleted",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row, gone } = yield* watching;
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            expect(yield* row(S1, none)).toStrictEqual({ session: S1, ...none });
            yield* Actions.call(send, { session: S1, id: I1, text: "one" });
            yield* row(S1, { running: true });
            yield* answer(models, ask);
            const asked = yield* row(S1, { running: false, needsUser: true });
            const entries = yield* until(S1, runEnds(1));
            expect(asked.end).toStrictEqual({
              seq: entries.findLast(({ kind }) => kind === "run-end")?.seq,
              tag: "WaitingForUser",
            });
            yield* Actions.call(notify, { session: S1, id: I2, text: "Job 7 is done" });
            yield* row(S1, { running: true, needsUser: true });
            yield* answer(models, text("noted"));
            const noticed = yield* row(S1, { running: false, needsUser: true });
            expect(noticed.end?.tag).toBe("Done");
            yield* Actions.call(send, { session: S1, id: I3, text: "my answer" });
            yield* row(S1, { running: true, needsUser: false });
            yield* answer(models, rejected);
            expect((yield* row(S1, { running: false })).end?.tag).toBe("Failed");
            yield* Actions.call(archive, { session: S1, archived: true });
            yield* row(S1, { archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            yield* gone(S1);
          }),
          { more: asker },
        );
      }).pipe(Effect.scoped),
  );

  it.effect("an interrupt ends the run as Interrupted, and no question is left behind", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asUi(
        models,
        Effect.gen(function* () {
          const { row } = yield* watching;
          yield* started;
          yield* nextRequest(models);
          yield* TestClock.adjust("1 second");
          const running = yield* row(S1, { running: true });
          yield* TestClock.adjust("1 second");
          yield* Actions.call(interrupt, { session: S1 });
          const stopped = yield* row(S1, { running: false });
          expect(stopped.end?.tag).toBe("Interrupted");
          expect(stopped.lastMessage).toBe(running.lastMessage);
        }),
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives each session its own row, and the same rows after a restart from the stored entries",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        const archivedNone = { ...none, archived: true };
        const before = yield* asUi(
          models,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* started;
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            yield* Actions.call(archive, { session: S2, archived: true });
            yield* answer(models, ask);
            yield* until(S1, runEnds(1));
            return [
              yield* row(S1, { needsUser: true, running: false }),
              yield* row(S2, archivedNone),
            ];
          }),
          { dir, more: asker },
        );
        const after = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            return [
              yield* row(S1, { needsUser: true, running: false }),
              yield* row(S2, archivedNone),
            ];
          }),
          { dir },
        );
        expect(after).toStrictEqual(before);
        expect(before[0]?.end?.tag).toBe("WaitingForUser");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "finds the question of a session that notices have run on, from the stored entries, and drops it once an input that is not a notice follows, however many notices come first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* started;
            yield* answer(models, ask);
            yield* until(S1, runEnds(1));
            for (let notice = 1; notice <= 6; notice += 1) {
              yield* Actions.call(notify, {
                session: S1,
                id: InputId.make(`01KDVDNB2B3W6KX8M3RXZ0Q4Q${notice}`),
                text: `Job ${notice} is done`,
              });
              yield* answer(models, text("noted"));
              yield* until(S1, runEnds(1 + notice));
            }
            yield* row(S1, { needsUser: true, running: false });
          }),
          { dir, more: asker },
        );
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* row(S1, { needsUser: true });
          }),
          { dir },
        );
        const answered = yield* scriptedModels;
        yield* asUi(
          answered,
          Effect.gen(function* () {
            yield* Actions.call(send, { session: S1, id: I3, text: "my answer" });
            yield* answer(answered, text("thanks"));
            yield* until(S1, runEnds(8));
            for (let notice = 7; notice <= 12; notice += 1) {
              yield* Actions.call(notify, {
                session: S1,
                id: InputId.make(`01KDVDNC2B3W6KX8M3RXZ0Q4Q${notice % 10}`),
                text: `Job ${notice} is done`,
              });
              yield* answer(answered, text("noted"));
              yield* until(S1, runEnds(8 + notice - 6));
            }
          }),
          { dir },
        );
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            yield* row(S1, { needsUser: false, running: false });
          }),
          { dir },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "counts an entry once that its first read and the tail both bring, so no list shows a run that has ended as running",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            yield* started;
            yield* answer(models, text("done"));
            yield* until(S1, runEnds(1));
          }),
          { dir },
        );
        const held = yield* Deferred.make<void>();
        const slow: typeof transcript = {
          ...transcript,
          setup: () =>
            Effect.map(transcript.setup(), (handlers) => ({
              ...handlers,
              newest: {
                run: (request, call) =>
                  Effect.andThen(Deferred.await(held), handlers.newest.run(request, call)),
              },
            })),
        };
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const lists: Array<ReadonlyArray<Row>> = [];
            yield* (yield* Actions.subscribe(LoopApi.actions.states, {})).pipe(
              Stream.runForEach((list) => Effect.sync(() => void lists.push(list))),
              Effect.forkScoped,
            );
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [
                { kind: "run-start", data: {} },
                { kind: "run-end", data: { _tag: "Done" } },
              ],
            });
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            yield* Deferred.succeed(held, undefined);
            yield* Effect.repeat(Effect.yieldNow, { times: 200 });
            return lists;
          }),
          { dir, transcript: slow },
        );
        expect(seen.length).toBeGreaterThan(0);
        expect(seen.flat().some(({ running }) => running)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves lastMessage for a message of the user and the end of a run that is Done, WaitingForUser or Failed, and for no notice, run-start, stop or other entry",
    () =>
      Effect.gen(function* () {
        const models = yield* scriptedModels;
        yield* asUi(
          models,
          Effect.gen(function* () {
            const { row, current } = yield* watching;
            const put = (...entries: [NewEntry, ...Array<NewEntry>]) =>
              Actions.call(TranscriptApi.actions.write, { session: S1, entries }).pipe(
                Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 })),
              );
            const hour = TestClock.adjust("1 hour");
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* row(S1, none);
            yield* hour;
            yield* put({ kind: "input", key: I1, data: { from: "pico/ui", text: "one" } });
            const sent = (yield* row(S1, {})).lastMessage;
            expect(sent).toBeGreaterThan(0);
            const quiet = [
              { kind: "input", key: I2, data: { from: "acme/jobs", text: "n", notice: true } },
              { kind: "run-start", data: {} },
              { kind: "run-end", data: { _tag: "Interrupted" } },
            ];
            for (const entry of quiet) {
              yield* TestClock.adjust("1 hour");
              yield* put(entry);
              expect(current(S1)?.lastMessage).toBe(sent);
            }
            let previous = sent ?? 0;
            for (const [tag, data] of [
              ["Done", { _tag: "Done" }],
              ["WaitingForUser", { _tag: "WaitingForUser" }],
              ["Failed", { _tag: "Failed", error: "bad" }],
            ] as const) {
              yield* TestClock.adjust("1 hour");
              yield* put({ kind: "run-start", data: {} }, { kind: "run-end", data });
              const now = current(S1);
              expect(now?.end?.tag).toBe(tag);
              expect(now?.lastMessage).toBeGreaterThan(previous);
              previous = now?.lastMessage ?? 0;
            }
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "gives lastMessage from the stored entries after a restart: the newest that counts, however many notices and stopped runs come after it, and null when none counts",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const times = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const put = (session: typeof S1, ...entries: [NewEntry, ...Array<NewEntry>]) =>
              Actions.call(TranscriptApi.actions.write, { session, entries });
            const at = Effect.map(
              Actions.call(TranscriptApi.actions.read, { session: S1, order: "desc", limit: 1 }),
              ({ entries }) => entries[0]?.at ?? 0,
            );
            yield* Actions.call(create, { id: S1, cwd: "/tmp/w", model: fable });
            yield* Actions.call(create, { id: S2, cwd: "/tmp/w", model: fable });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, { kind: "input", key: I1, data: { from: "pico/ui", text: "a" } });
            yield* put(S2, {
              kind: "input",
              key: I2,
              data: { from: "acme/jobs", text: "n", notice: true },
            });
            yield* TestClock.adjust("1 hour");
            yield* put(
              S1,
              { kind: "run-start", data: {} },
              { kind: "run-end", data: { _tag: "Done" } },
            );
            const done = yield* at;
            for (let i = 0; i < 10; i += 1) {
              yield* TestClock.adjust("1 hour");
              yield* put(
                S1,
                {
                  kind: "input",
                  key: InputId.make(`01KDVDNB2B3W6KX8M3RXZ0Q4A${i}`),
                  data: { from: "acme/jobs", text: "n", notice: true },
                },
                { kind: "run-start", data: {} },
                { kind: "run-end", data: { _tag: "Interrupted" } },
              );
            }
            yield* Actions.call(create, { id: S3, cwd: "/tmp/w", model: fable });
            yield* Actions.call(create, { id: S4, cwd: "/tmp/w", model: fable });
            const lastAt = (session: typeof S1) =>
              Effect.map(
                Actions.call(TranscriptApi.actions.read, { session, order: "desc", limit: 1 }),
                ({ entries }) => entries[0]?.at ?? 0,
              );
            yield* TestClock.adjust("1 hour");
            const sent = (n: number) => ({
              kind: "input" as const,
              key: InputId.make(`01KDVDNB2B3W6KX8M3RXZ0Q4C${n}`),
              data: { from: "pico/ui", text: "a" },
            });
            yield* put(S3, sent(1));
            yield* TestClock.adjust("1 hour");
            yield* put(
              S3,
              { kind: "run-start", data: {} },
              { kind: "run-end", data: { _tag: "Done" } },
            );
            const doneThree = yield* lastAt(S3);
            yield* TestClock.adjust("1 hour");
            yield* put(
              S3,
              { kind: "run-start", data: {} },
              { kind: "run-end", data: { _tag: "Interrupted" } },
            );
            yield* put(S4, sent(2));
            yield* TestClock.adjust("1 hour");
            yield* put(
              S4,
              { kind: "run-start", data: {} },
              { kind: "run-end", data: { _tag: "Done" } },
            );
            yield* TestClock.adjust("1 hour");
            yield* put(S4, sent(3));
            const sentFour = yield* lastAt(S4);
            return [done, doneThree, sentFour];
          }),
          { dir },
        );
        const read = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            const [one, two, three, four] = [
              yield* row(S1, {}),
              yield* row(S2, {}),
              yield* row(S3, {}),
              yield* row(S4, {}),
            ];
            return [one.lastMessage, two.lastMessage, three.lastMessage, four.lastMessage];
          }),
          { dir },
        );
        expect(read).toStrictEqual([times[0], null, times[1], times[2]]);
      }).pipe(Effect.scoped),
  );

  it.effect("reads again a second after a read of the transcript fails", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      let failures = 1;
      const flaky: typeof transcript = {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            newest: {
              run: (request, call) =>
                failures-- > 0
                  ? Effect.die("the database is locked")
                  : handlers.newest.run(request, call),
            },
          })),
      };
      yield* asUi(
        models,
        Effect.gen(function* () {
          const { row } = yield* watching;
          yield* started;
          yield* Effect.repeat(Effect.yieldNow, { times: 100 });
          yield* TestClock.adjust("1 second");
          yield* row(S1, { running: true });
        }),
        { transcript: flaky },
      );
    }).pipe(Effect.scoped),
  );

  it.effect(
    "gives wait the time of the run-end that left the session waiting and what its newest question says, keeps both through a notice, changes about when a run asks again and since when that run ends, drops wait at the answer, and gives the same after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const put = (session: typeof S1, ...entries: [NewEntry, ...Array<NewEntry>]) =>
          Actions.call(TranscriptApi.actions.write, { session, entries }).pipe(
            Effect.andThen(Effect.repeat(Effect.yieldNow, { times: 200 })),
          );
        const lastAt = (session: typeof S1) =>
          Effect.map(
            Actions.call(TranscriptApi.actions.read, {
              session,
              order: "desc",
              limit: 1,
            }),
            ({ entries }) => entries[0]?.at ?? 0,
          );
        const start = { kind: "run-start", data: {} } as const;
        const waits = {
          kind: "run-end",
          data: { _tag: "WaitingForUser" },
        } as const;
        const notice = {
          kind: "input",
          key: I2,
          data: { from: "acme/jobs", text: "n", notice: true },
        } as const;
        const seen = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row, current } = yield* watching;
            yield* Actions.call(create, {
              id: S1,
              cwd: "/tmp/w",
              model: fable,
            });
            yield* Actions.call(create, {
              id: S2,
              cwd: "/tmp/w",
              model: fable,
            });
            yield* TestClock.adjust("1 hour");
            yield* put(
              S1,
              start,
              {
                kind: "wait-for-user",
                data: { about: "Publish 2026.1231.1 to npm?" },
              },
              start,
            );
            const open = yield* row(S1, { needsUser: false, running: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, waits);
            const first = yield* lastAt(S1);
            const asked = yield* row(S1, { needsUser: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, notice, start, {
              kind: "wait-for-user",
              data: { about: "Which branch?" },
            });
            const reasked = yield* row(S1, { running: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, { kind: "run-end", data: { _tag: "Done" } });
            const noticed = yield* row(S1, { running: false });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, start, { kind: "wait-for-user", data: {} }, waits);
            const second = yield* lastAt(S1);
            const bare = yield* row(S1, {
              wait: { since: second, about: null },
            });
            yield* put(S2, start, { kind: "wait-for-user", data: {} }, waits);
            const none = yield* row(S2, { needsUser: true });
            yield* TestClock.adjust("1 hour");
            yield* put(S1, {
              ...notice,
              key: I3,
              data: { from: "pico/ui", text: "ok" },
            });
            const answered = yield* row(S1, { needsUser: false });
            return {
              open,
              first,
              asked,
              reasked,
              noticed,
              second,
              bare,
              none,
              answered,
              current,
            };
          }),
          { dir },
        );
        expect(seen.open).not.toHaveProperty("wait");
        expect(seen.asked.wait).toStrictEqual({
          since: seen.first,
          about: "Publish 2026.1231.1 to npm?",
        });
        expect(seen.reasked.wait).toStrictEqual({
          since: seen.first,
          about: "Which branch?",
        });
        expect(seen.noticed.wait).toStrictEqual({
          since: seen.first,
          about: "Which branch?",
        });
        expect(seen.second).toBeGreaterThan(seen.first);
        expect(seen.bare.wait).toStrictEqual({
          since: seen.second,
          about: null,
        });
        expect(seen.none.wait?.about).toBeNull();
        expect(seen.answered).not.toHaveProperty("wait");
        const after = yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { row } = yield* watching;
            return [yield* row(S1, {}), yield* row(S2, {})];
          }),
          { dir },
        );
        expect(after[0]).not.toHaveProperty("wait");
        expect(after[1]?.wait).toStrictEqual(seen.none.wait);
      }).pipe(Effect.scoped),
  );

  it.effect("sends no list for an entry that leaves every row as it was", () =>
    Effect.gen(function* () {
      const models = yield* scriptedModels;
      yield* asUi(
        models,
        Effect.gen(function* () {
          const { row, count } = yield* watching;
          yield* started;
          yield* answer(models, text("done"));
          const entries = yield* until(S1, runEnds(1));
          yield* row(S1, {
            running: false,
            end: {
              seq: entries.findLast(({ kind }) => kind === "run-end")?.seq,
              tag: "Done",
            } as never,
          });
          yield* Effect.repeat(Effect.yieldNow, { times: 200 });
          const lists = count();
          yield* Actions.call(TranscriptApi.actions.write, {
            session: S1,
            entries: [
              {
                kind: "input",
                key: I2,
                data: { from: "acme/notes", text: "a note", notice: true },
              },
            ],
          });
          yield* Effect.repeat(Effect.yieldNow, { times: 200 });
          expect(count()).toBe(lists);
        }),
      );
    }).pipe(Effect.scoped),
  );
});
