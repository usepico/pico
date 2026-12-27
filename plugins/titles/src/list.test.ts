import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { transcript } from "@usepico/transcript";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { TitlesApi } from "./api.ts";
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

type Titles = typeof TitlesApi.actions.list.output.Type;

// The lists of a subscription: next answers the first one that passes check, and seen holds all.
const subscribed = Effect.gen(function* () {
  const seen: Array<Titles> = [];
  const lists = yield* Queue.unbounded<Titles>();
  yield* (yield* Actions.subscribe(TitlesApi.actions.list, {})).pipe(
    Stream.runForEach((list) => {
      seen.push(list);
      return Queue.offer(lists, list);
    }),
    Effect.forkScoped,
  );
  const next = (wanted: Titles) =>
    Effect.repeat(Queue.take(lists), {
      until: (list) => JSON.stringify(list) === JSON.stringify(wanted),
    });
  return { seen, next };
});

let written = 0;

// An input another plugin writes straight to the transcript, with a key of its own.
const input = (session: SessionId, data: unknown) =>
  Actions.call(TranscriptApi.actions.write, {
    session,
    entries: [{ kind: "input", key: `01KDVDNC${String((written += 1)).padStart(18, "0")}`, data }],
  });

const said = (session: SessionId, text: string, notice?: true) =>
  input(session, notice === undefined ? { from: "acme/notes", text } : { from: "acme/notes", text, notice });

const create = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.create, { id: session, cwd: "/tmp/w" });

const remove = (session: SessionId) =>
  Actions.call(TranscriptApi.actions.delete, { session });

// A door that holds what passes through it from the moment it is shut until it is opened.
const door = Effect.gen(function* () {
  let shut: Deferred.Deferred<void> | undefined;
  return {
    shut: Effect.gen(function* () {
      shut = yield* Deferred.make<void>();
    }),
    open: Effect.suspend(() => {
      const held = shut;
      shut = undefined;
      return held === undefined ? Effect.void : Deferred.succeed(held, undefined);
    }),
    pass: <A>(value: A) =>
      Effect.suspend(() =>
        shut === undefined ? Effect.succeed(value) : Effect.as(Deferred.await(shut), value),
      ),
  };
});

// pico/transcript, except that its sessions and tail streams read only while their doors are open.
const delivering = (
  doors: Record<"sessions" | "tail", Effect.Success<typeof door>>,
  base: typeof transcript = transcript,
): typeof transcript => ({
  ...base,
  setup: (settings) =>
    Effect.map(base.setup(settings), (handlers) => ({
      ...handlers,
      sessions: {
        run: (request, call) =>
          Effect.map(handlers.sessions.run(request, call), (stream) =>
            Stream.transformPull(stream, (pull) =>
              Effect.succeed(Effect.andThen(doors.sessions.pass(undefined), pull)),
            ),
          ),
      },
      tail: {
        run: (request, call) =>
          Effect.map(handlers.tail.run(request, call), (stream) =>
            Stream.transformPull(stream, (pull) =>
              Effect.succeed(Effect.andThen(doors.tail.pass(undefined), pull)),
            ),
          ),
      },
    })),
});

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
            yield* Actions.call(notify, { session: S1, id: I1, text: "Job 7 is done" });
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

  it.effect("titles an image without text and a first line that has spaces and line breaks before it", () =>
    Effect.gen(function* () {
      yield* asTitles(
        yield* scriptedModels,
        Effect.gen(function* () {
          const { next } = yield* subscribed;
          for (const session of [S1, S2, S9]) yield* create(session);
          yield* input(S1, { from: "acme/notes", text: "", images: [{ session: S1, hash: "a".repeat(64), mime: "image/png", width: 1, height: 1 }] });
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

  it.effect("answers null for a session whose input cannot be read, and the title of the others", () =>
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

  describe("a new session with the id of a deleted one", () => {
    const own = (title: string | null) => [
      { session: S1, title },
      { session: S3, title: null },
    ];

    const replaced = (text: string | null) =>
      Effect.gen(function* () {
        yield* remove(S1);
        yield* create(S1);
        if (text !== null) yield* said(S1, text);
      });

    // Shuts both doors, then makes S3, whose wake-up the reads that are under way spend, so that
    // everything after it waits at the doors.
    const scene = (
      script: (
        doors: Record<"sessions" | "tail", Effect.Success<typeof door>>,
        lists: Effect.Success<typeof subscribed>,
      ) => Effect.Effect<void, ActionFailed, never>,
    ) =>
      Effect.gen(function* () {
        const doors = { sessions: yield* door, tail: yield* door };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            yield* said(S1, "Add a dark mode");
            const lists = yield* subscribed;
            yield* lists.next([{ session: S1, title: "Add a dark mode" }]);
            yield* Effect.all([doors.sessions.shut, doors.tail.shut]);
            yield* create(S3);
            yield* lists.next(own("Add a dark mode"));
            yield* settle;
            yield* script(doors, lists);
          }),
          { transcript: delivering(doors) },
        );
      }).pipe(Effect.scoped);

    const titlesSince = (seen: ReadonlyArray<Titles>, before: number) =>
      seen.slice(before).map((list) => list.map(({ title }) => title));

    it.effect("has its own title when its input reaches the list through the tail before the sessions", () =>
      scene((doors, { seen, next }) =>
        Effect.gen(function* () {
          const before = seen.length;
          yield* replaced("Fix the login");
          yield* doors.tail.open;
          yield* settle;
          yield* doors.sessions.open;
          yield* next(own("Fix the login"));
          yield* settle;
          expect(titlesSince(seen, before)).toStrictEqual([["Fix the login", null]]);
        }),
      ),
    );

    it.effect("has its own title when its input reaches the list through the tail after the sessions", () =>
      scene((doors, { seen, next }) =>
        Effect.gen(function* () {
          const before = seen.length;
          yield* replaced("Fix the login");
          yield* doors.sessions.open;
          yield* next(own("Fix the login"));
          yield* doors.tail.open;
          yield* settle;
          expect(titlesSince(seen, before)).toStrictEqual([["Fix the login", null]]);
        }),
      ),
    );

    it.effect("has no title until its own first input, when the sessions list it as before", () =>
      scene((doors, { seen, next }) =>
        Effect.gen(function* () {
          const before = seen.length;
          yield* replaced(null);
          yield* doors.sessions.open;
          yield* next(own(null));
          yield* said(S1, "Fix the login");
          yield* doors.tail.open;
          yield* next(own("Fix the login"));
          expect(titlesSince(seen, before)).toStrictEqual([
            [null, null],
            ["Fix the login", null],
          ]);
        }),
      ),
    );

    it.effect("has no title while its first input is a notice, and the title of the input after it", () =>
      scene((doors, { seen, next }) =>
        Effect.gen(function* () {
          const before = seen.length;
          yield* replaced(null);
          yield* said(S1, "Job 7 is done", true);
          yield* doors.sessions.open;
          yield* next(own(null));
          yield* said(S1, "Fix the login");
          yield* doors.tail.open;
          yield* next(own("Fix the login"));
          expect(titlesSince(seen, before)).toStrictEqual([
            [null, null],
            ["Fix the login", null],
          ]);
        }),
      ),
    );

    it.effect("does not list a session whose input the tail brings after the sessions saw it deleted", () =>
      scene((doors, { seen, next }) =>
        Effect.gen(function* () {
          const before = seen.length;
          yield* said(S1, "Rename the report");
          yield* remove(S1);
          yield* doors.sessions.open;
          yield* next([{ session: S3, title: null }]);
          yield* doors.tail.open;
          yield* made(S2);
          yield* next([
            { session: S2, title: null },
            { session: S3, title: null },
          ]);
          expect(titlesSince(seen, before)).toStrictEqual([[null], [null, null]]);
        }),
      ),
    );
  });

  it.effect(
    "reads nothing and sends no list for entries that cannot change a title, which are every entry but the first input that is not a notice of a session that has none",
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
    "keeps its list for every subscriber when the transcript cannot be read, and reads what it missed at the next change, and reads its first list again each second until it can",
    () =>
      Effect.gen(function* () {
        let broken = "";
        const failed: Array<string> = [];
        const unless = <A, E, R>(name: string, answer: Effect.Effect<A, E, R>) =>
          Effect.suspend(() => {
            if (name !== broken) return answer;
            failed.push(name);
            return Effect.die("the disk is busy");
          });
        const breaking: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              first: { run: (request, call) => unless("first", handlers.first.run(request, call)) },
              read: { run: (request, call) => unless("read", handlers.read.run(request, call)) },
            })),
        };
        const during = <A, E, R>(name: string, change: Effect.Effect<A, E, R>) =>
          Effect.gen(function* () {
            const before = failed.length;
            broken = name;
            yield* change;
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
            yield* during("first", create(S9));
            yield* said(S1, "Add a dark mode");
            yield* shows([
              { session: S1, title: "Add a dark mode" },
              { session: S2, title: null },
            ]);
            yield* said(S2, "Fix the login");
            yield* create(S3);
            yield* shows([
              { session: S9, title: null },
              { session: S1, title: "Add a dark mode" },
              { session: S2, title: "Fix the login" },
              { session: S3, title: null },
            ]);
          }),
          { transcript: breaking },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps its list when the input after a notice cannot be read, and reads it at the next change of the sessions",
    () =>
      Effect.gen(function* () {
        let broken = false;
        let failures = 0;
        const breaking: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              read: {
                run: (request, call) =>
                  Effect.suspend(() => {
                    if (!broken) return handlers.read.run(request, call);
                    failures += 1;
                    return Effect.die("the disk is busy");
                  }),
              },
            })),
        };
        const doors = { sessions: yield* door, tail: yield* door };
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
            broken = true;
            yield* doors.sessions.open;
            yield* Effect.repeat(Effect.yieldNow, { until: () => failures > 0 });
            yield* settle;
            broken = false;
            expect(seen.at(-1)).toStrictEqual([
              { session: S1, title: null },
              { session: S3, title: null },
            ]);
            yield* said(S2, "Fix the login");
            yield* create(S9);
            yield* next([
              { session: S9, title: null },
              { session: S1, title: null },
              { session: S2, title: "Fix the login" },
              { session: S3, title: null },
            ]);
          }),
          { transcript: delivering(doors, breaking) },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "follows the sessions again a second after the transcript ended their list with a failure",
    () =>
      Effect.gen(function* () {
        const lost = yield* Deferred.make<never, ActionFailed>();
        let lists = 0;
        const losing: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              sessions: {
                run: (request, call) =>
                  Effect.map(handlers.sessions.run(request, call), (stream) => {
                    lists += 1;
                    return lists === 1
                      ? Stream.merge(stream, Stream.fromEffect(Deferred.await(lost)))
                      : stream;
                  }),
              },
            })),
        };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { next } = yield* subscribed;
            yield* next([]);
            yield* Deferred.fail(lost, ActionFailed.failed("the disk is busy"));
            yield* settle;
            yield* made(S1);
            yield* TestClock.adjust("1 second");
            yield* next([{ session: S1, title: null }]);
          }),
          { transcript: losing },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "follows the tail again a second after it ended with a failure, and shows an input written meanwhile",
    () =>
      Effect.gen(function* () {
        const lost = yield* Deferred.make<never, ActionFailed>();
        let tails = 0;
        const losing: typeof transcript = {
          ...transcript,
          setup: (settings) =>
            Effect.map(transcript.setup(settings), (handlers) => ({
              ...handlers,
              tail: {
                run: (request, call) =>
                  Effect.map(handlers.tail.run(request, call), (stream) => {
                    tails += 1;
                    return tails === 1
                      ? Stream.merge(stream, Stream.fromEffect(Deferred.await(lost)))
                      : stream;
                  }),
              },
            })),
        };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            const { next } = yield* subscribed;
            yield* next([{ session: S1, title: null }]);
            yield* Deferred.fail(lost, ActionFailed.failed("the disk is busy"));
            yield* settle;
            yield* said(S1, "Fix the login");
            yield* TestClock.adjust("1 second");
            yield* next([{ session: S1, title: "Fix the login" }]);
          }),
          { transcript: losing },
        );
      }).pipe(Effect.scoped),
  );
});
