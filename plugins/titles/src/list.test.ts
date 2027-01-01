import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions, type Call } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { TranscriptApi, Seq } from "@usepico/transcript/api";
import {
  delivering,
  door,
  create,
  input,
  remove,
  said,
  subscribed,
  type Titles,
} from "../test/lists.ts";
import {
  asTitles,
  I1,
  I2,
  I3,
  made,
  onActionCall,
  S1,
  S2,
  S3,
  S9,
  scriptedModels,
  settle,
  tempDir,
} from "../test/titles.ts";

const { notify, send } = LoopApi.actions;

describe("titles", () => {
  it.effect(
    "streams every session with the first line of its first input that is not a notice, which later inputs leave, again after each session made or deleted, and from the stored inputs after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const last: Titles = [{ session: S1, title: "Add a dark mode" }];
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { seen, next } = yield* subscribed;
            yield* next([]);
            yield* made(S2);
            yield* next([{ session: S2, title: null }]);
            yield* made(S1);
            yield* next([
              { session: S1, title: null },
              { session: S2, title: null },
            ]);
            yield* Actions.call(notify, {
              session: S1,
              id: I1,
              text: "Job 7 is done",
              start: Seq.make(0),
            });
            yield* Actions.call(send, {
              session: S1,
              id: I2,
              text: "\n  Add a dark mode\nwith a toggle",
            });
            yield* next([
              { session: S1, title: "Add a dark mode" },
              { session: S2, title: null },
            ]);
            yield* Actions.call(send, { session: S1, id: I3, text: "Fix the login" });
            yield* settle;
            yield* Actions.call(LoopApi.actions.archive, { session: S2, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S2 });
            yield* next(last);
            expect(seen.flat().map(({ title }) => title)).not.toContain("Job 7 is done");
            expect(seen.flat().map(({ title }) => title)).not.toContain("Fix the login");
            expect(new Set(seen.map((list) => JSON.stringify(list))).size).toBe(seen.length);
          }),
          { dir },
        );
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const [first, second] = [yield* subscribed, yield* subscribed];
            yield* first.next(last);
            yield* second.next(last);
            expect([first.seen, second.seen]).toStrictEqual([[last], [last]]);
          }),
          { dir },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "titles an image without text and a first line that has spaces and line breaks before it",
    () =>
      Effect.gen(function* () {
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { next } = yield* subscribed;
            for (const session of [S1, S2, S9]) yield* create(session);
            yield* input(S1, {
              from: "acme/notes",
              text: "",
              images: [
                { session: S1, hash: "a".repeat(64), mime: "image/png", width: 1, height: 1 },
              ],
            });
            yield* said(S2, " \n\n 修复登录\nsecond line");
            yield* next([
              { session: S9, title: null },
              { session: S1, title: "1 image" },
              { session: S2, title: "修复登录" },
            ]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers null for a session whose input cannot be read, and the title of the others",
    () =>
      Effect.gen(function* () {
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            for (const session of [S1, S9]) yield* made(session);
            yield* input(S1, "not an input");
            yield* Actions.call(send, { session: S9, id: I1, text: "Fix the login" });
            const { next } = yield* subscribed;
            yield* next([
              { session: S9, title: "Fix the login" },
              { session: S1, title: null },
            ]);
          }),
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "calls neither first nor read and sends no list for entries that cannot change a title, which are every entry but the first input that is not a notice of a session that has none",
    () =>
      Effect.gen(function* () {
        const reads: Array<string> = [];
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* said(S1, "Add a dark mode");
            const { seen, next } = yield* subscribed;
            yield* next([{ session: S1, title: "Add a dark mode" }]);
            reads.length = 0;
            yield* Effect.forEach(
              [0, 1, 2],
              (n) =>
                Actions.call(TranscriptApi.actions.write, {
                  session: S1,
                  entries: [{ kind: "tool-result", data: { n, text: "x".repeat(50_000) } }],
                }),
              { discard: true },
            );
            yield* said(S1, "Fix the login");
            yield* said(S1, "Job 7 is done", true);
            yield* settle;
            expect([reads, seen.length]).toStrictEqual([[], 1]);
          }),
          {
            more: () =>
              onActionCall((value) => {
                if (value.call.action === TranscriptApi.actions.first.name) reads.push("first");
                if (value.call.action === TranscriptApi.actions.read.name) reads.push("read");
                return Effect.succeed(value);
              }),
          },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows an input written after the sessions were read and before the read answered",
    () =>
      Effect.gen(function* () {
        const held = door();
        const slow: typeof transcript = {
          ...transcript,
          setup: () =>
            Effect.map(transcript.setup(), (handlers) => ({
              ...handlers,
              first: {
                run: (request, call) =>
                  Effect.flatMap(handlers.first.run(request, call), (entries) =>
                    request.kind === "input" ? held.pass(entries) : Effect.succeed(entries),
                  ),
              },
            })),
        };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* held.shut;
            const { seen, next } = yield* subscribed;
            yield* settle;
            yield* said(S1, "Fix the login");
            yield* settle;
            yield* held.open;
            yield* next([{ session: S1, title: "Fix the login" }]);
            expect(seen.map((list) => list.map(({ title }) => title))).toStrictEqual([
              [null],
              ["Fix the login"],
            ]);
          }),
          { transcript: slow },
        );
      }).pipe(Effect.scoped),
  );

  const store = (session: typeof S1, title: string) =>
    Actions.call(TranscriptApi.actions.write, {
      session,
      entries: [{ kind: "title", key: "title", data: { title } }],
    });

  it.effect(
    "streams a stored title instead of the first line, when it is written and after a restart, and ignores one that cannot be read",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            for (const session of [S1, S2, S3]) yield* create(session);
            yield* said(S1, "Add a dark mode");
            yield* said(S2, "Fix the login");
            yield* said(S3, "Rename the report");
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S3,
              entries: [{ kind: "title", key: "title", data: { text: 1 } }],
            });
            const { next } = yield* subscribed;
            yield* next([
              { session: S1, title: "Add a dark mode" },
              { session: S2, title: "Fix the login" },
              { session: S3, title: "Rename the report" },
            ]);
            yield* store(S1, "Dark mode");
            yield* next([
              { session: S1, title: "Dark mode" },
              { session: S2, title: "Fix the login" },
              { session: S3, title: "Rename the report" },
            ]);
            yield* store(S2, "Login");
            yield* said(S1, "Later");
            yield* next([
              { session: S1, title: "Dark mode" },
              { session: S2, title: "Login" },
              { session: S3, title: "Rename the report" },
            ]);
          }),
          { dir },
        );
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { next } = yield* subscribed;
            yield* next([
              { session: S1, title: "Dark mode" },
              { session: S2, title: "Login" },
              { session: S3, title: "Rename the report" },
            ]);
          }),
          { dir },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reads the first entries of a session only when it is made or its title entry comes, never again when another session is made or deleted",
    () =>
      Effect.gen(function* () {
        const reads: Array<string> = [];
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* said(S1, "Add a dark mode");
            const { next } = yield* subscribed;
            yield* next([{ session: S1, title: "Add a dark mode" }]);
            reads.length = 0;
            yield* create(S2);
            yield* next([
              { session: S1, title: "Add a dark mode" },
              { session: S2, title: null },
            ]);
            yield* remove(S2);
            yield* next([{ session: S1, title: "Add a dark mode" }]);
            expect(reads).toStrictEqual(["first", "first"]);
            reads.length = 0;
            yield* store(S1, "Dark mode");
            yield* next([{ session: S1, title: "Dark mode" }]);
            yield* said(S1, "Later");
            yield* store(S1, "Another");
            yield* settle;
            expect(reads).toStrictEqual(["first"]);
          }),
          {
            more: () =>
              onActionCall((value) => {
                if (value.call.action === TranscriptApi.actions.first.name) reads.push("first");
                return Effect.succeed(value);
              }),
          },
        );
      }).pipe(Effect.scoped),
  );

  describe("when the transcript cannot be read", () => {
    // pico/transcript, except that its first and read answer a defect while broken holds their name. A read that
    // pages back from a seq is pico/loop's, which reads the transcript too; it breaks but is not counted in failed.
    const breaking = (broken: () => string, failed: Array<string>): typeof transcript => {
      const unless = <A, E, R>(name: string, answer: Effect.Effect<A, E, R>, counted = true) =>
        Effect.suspend(() => {
          if (name !== broken()) return answer;
          if (counted) failed.push(name);
          return Effect.die("the disk is busy");
        });
      return {
        ...transcript,
        setup: () =>
          Effect.map(transcript.setup(), (handlers) => ({
            ...handlers,
            first: { run: (request, call) => unless("first", handlers.first.run(request, call)) },
            read: {
              run: (request, call) =>
                unless("read", handlers.read.run(request, call), request.before === undefined),
            },
          })),
      };
    };

    it.effect(
      "keeps its list for every subscriber, reads everything again a second later, and reads its first list again each second until it can",
      () =>
        Effect.gen(function* () {
          let broken = "";
          const failed: Array<string> = [];
          const failing = (name: string) =>
            Effect.gen(function* () {
              const before = failed.length;
              broken = name;
              yield* Effect.repeat(Effect.yieldNow, { until: () => failed.length > before });
              broken = "";
            });
          yield* asTitles(
            yield* scriptedModels,
            Effect.gen(function* () {
              for (const session of [S1, S2]) yield* create(session);
              broken = "first";
              const both = [yield* subscribed, yield* subscribed];
              const shows = (wanted: Titles) => Effect.forEach(both, ({ next }) => next(wanted));
              yield* settle;
              yield* TestClock.adjust("1 second");
              yield* settle;
              expect([failed, both.map(({ seen }) => seen)]).toStrictEqual([
                ["first", "first"],
                [[], []],
              ]);
              broken = "";
              yield* TestClock.adjust("1 second");
              yield* shows([
                { session: S1, title: null },
                { session: S2, title: null },
              ]);
              yield* said(S2, "Job 7 is done", true);
              yield* settle;
              yield* Effect.all([failing("first"), create(S9)], { concurrency: "unbounded" });
              yield* said(S1, "Add a dark mode");
              yield* said(S2, "Fix the login");
              yield* settle;
              expect(both.map(({ seen }) => seen.length)).toStrictEqual([1, 1]);
              yield* TestClock.adjust("1 second");
              yield* shows([
                { session: S9, title: null },
                { session: S1, title: "Add a dark mode" },
                { session: S2, title: "Fix the login" },
              ]);
            }),
            { transcript: breaking(() => broken, failed) },
          );
        }).pipe(Effect.scoped),
    );

    it.effect("reads the input after a notice again a second later when it could not", () =>
      Effect.gen(function* () {
        let broken = "";
        const failed: Array<string> = [];
        const doors = { sessions: door(), tail: door() };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            const { seen, next } = yield* subscribed;
            yield* next([{ session: S1, title: null }]);
            yield* doors.sessions.shut;
            yield* create(S3);
            yield* next([
              { session: S1, title: null },
              { session: S3, title: null },
            ]);
            yield* settle;
            yield* create(S2);
            yield* said(S2, "Job 7 is done", true);
            broken = "read";
            yield* doors.sessions.open;
            yield* Effect.repeat(Effect.yieldNow, { until: () => failed.length > 0 });
            broken = "";
            yield* settle;
            expect(seen.length).toBe(2);
            yield* said(S2, "Fix the login");
            yield* TestClock.adjust("1 second");
            yield* next([
              { session: S1, title: null },
              { session: S2, title: "Fix the login" },
              { session: S3, title: null },
            ]);
          }),
          {
            transcript: delivering(
              doors,
              breaking(() => broken, failed),
            ),
          },
        );
      }).pipe(Effect.scoped),
    );
  });

  describe("when a stream of the transcript ends", () => {
    const ways = {
      "with a failure": (lost: Deferred.Deferred<void, ActionFailed>) =>
        Deferred.fail(lost, ActionFailed.failed("the disk is busy")),
      "without one": (lost: Deferred.Deferred<void, ActionFailed>) =>
        Deferred.succeed(lost, undefined),
    };
    for (const name of ["sessions", "tail"] as const) {
      for (const [way, end] of Object.entries(ways)) {
        it.effect(
          `follows the ${name} again a second later, and shows an input written meanwhile, when it ends ${way}`,
          () =>
            Effect.gen(function* () {
              const lost = yield* Deferred.make<void, ActionFailed>();
              // The asking of titles follows the tail from its setup on, before the script runs, so the
              // list's is the first one of pico/titles after the script subscribes to the list, whichever
              // order the two subscriptions were made in.
              let listening = false;
              let ended = false;
              const endsFirst = <A, R>(
                which: typeof name,
                stream: Stream.Stream<A, ActionFailed, R>,
                call: Call,
              ) => {
                if (which !== name || ended || !listening || call.by !== "pico/titles")
                  return stream;
                ended = true;
                return Stream.interruptWhen(stream, Deferred.await(lost));
              };
              const ending: typeof transcript = {
                ...transcript,
                setup: () =>
                  Effect.map(transcript.setup(), (handlers) => ({
                    ...handlers,
                    sessions: {
                      run: (request, call) =>
                        Effect.map(handlers.sessions.run(request, call), (stream) =>
                          endsFirst("sessions", stream, call),
                        ),
                    },
                    tail: {
                      run: (request, call) =>
                        Effect.map(handlers.tail.run(request, call), (stream) =>
                          endsFirst("tail", stream, call),
                        ),
                    },
                  })),
              };
              yield* asTitles(
                yield* scriptedModels,
                Effect.gen(function* () {
                  yield* create(S1);
                  listening = true;
                  const { next } = yield* subscribed;
                  yield* next([{ session: S1, title: null }]);
                  yield* end(lost);
                  yield* settle;
                  yield* said(S1, "Fix the login");
                  yield* settle;
                  yield* TestClock.adjust("1 second");
                  yield* next([{ session: S1, title: "Fix the login" }]);
                }),
                { transcript: ending },
              );
            }).pipe(Effect.scoped),
        );
      }
    }
  });
});
