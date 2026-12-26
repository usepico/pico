import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { Actions } from "@usepico/kernel-api";
import { InputId, LoopApi } from "@usepico/loop/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import {
  asUi,
  fable,
  I1,
  I2,
  I3,
  onActionCall,
  S1,
  S2,
  S9,
  scriptedModels,
  settle,
  tempDir,
} from "../test/loop.ts";

const { archive, create, notify, send, titles } = LoopApi.actions;
const I4 = InputId.make("01KDVDNB2B3W6KX8M3RXZ0Q4QV");

const made = (id: SessionId) => Actions.call(create, { id, cwd: "/tmp/w", model: fable });

type Titles = typeof titles.output.Type;

// The lists of a subscription: next answers the first one that passes check, and seen holds all.
const subscribed = Effect.gen(function* () {
  const seen: Array<Titles> = [];
  const lists = yield* Queue.unbounded<Titles>();
  yield* (yield* Actions.subscribe(titles, {})).pipe(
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

describe("titles", () => {
  it.effect(
    "streams every session with the first line of its first input that is not a notice, which later inputs leave, again after each session made or deleted, and from the stored inputs after a restart",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const last: Titles = [{ session: S1, title: "Add a dark mode" }];
        yield* asUi(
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
            yield* Actions.call(archive, { session: S2, archived: true });
            yield* Actions.call(LoopApi.actions.delete, { session: S2 });
            yield* next(last);
            expect(seen.flat().map(({ title }) => title)).not.toContain("Job 7 is done");
            expect(seen.flat().map(({ title }) => title)).not.toContain("Fix the login");
            expect(new Set(seen.map((list) => JSON.stringify(list))).size).toBe(seen.length);
          }),
          { dir },
        );
        yield* asUi(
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
    "gives a new session with the id of a deleted one its own title, also when it is there before the list without the deleted one is read",
    () =>
      Effect.gen(function* () {
        let hold = Effect.void;
        const holdLists = () =>
          onActionCall((value) =>
            value.call.action === TranscriptApi.actions.list.name
              ? Effect.as(hold, value)
              : Effect.succeed(value),
          );
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            const { seen, next } = yield* subscribed;
            yield* made(S1);
            yield* Actions.call(send, { session: S1, id: I1, text: "Add a dark mode" });
            yield* next([{ session: S1, title: "Add a dark mode" }]);
            yield* Actions.call(archive, { session: S1, archived: true });
            const gate = yield* Deferred.make<void>();
            hold = Deferred.await(gate);
            yield* Actions.call(LoopApi.actions.delete, { session: S1 });
            yield* made(S1);
            yield* Deferred.succeed(gate, undefined);
            yield* next([{ session: S1, title: null }]);
            const before = seen.length;
            yield* Actions.call(send, { session: S1, id: I2, text: "Fix the login" });
            yield* next([{ session: S1, title: "Fix the login" }]);
            expect(seen.slice(before).flat()).toStrictEqual([
              { session: S1, title: "Fix the login" },
            ]);
          }),
          { more: holdLists },
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers null for a session whose input cannot be read, and the title of the others",
    () =>
      Effect.gen(function* () {
        yield* asUi(
          yield* scriptedModels,
          Effect.gen(function* () {
            for (const session of [S1, S9]) yield* made(session);
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "input", key: I4, data: "not an input" }],
            });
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
});
