import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { type Script } from "@usepico/kernel/testing";
import { Actions } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { create, delivering, door, remove, said, subscribed, type Titles } from "../test/lists.ts";
import { asTitles, made, S1, S2, S3, scriptedModels, settle } from "../test/titles.ts";

describe("titles", () => {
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
        doors: Record<"sessions" | "tail", ReturnType<typeof door>>,
        lists: Effect.Success<typeof subscribed>,
      ) => Script<void>,
      before: string | null = "Add a dark mode",
    ) =>
      Effect.gen(function* () {
        const doors = { sessions: door(), tail: door() };
        yield* asTitles(
          yield* scriptedModels,
          Effect.gen(function* () {
            yield* create(S1);
            if (before !== null) yield* said(S1, before);
            const lists = yield* subscribed;
            yield* lists.next([{ session: S1, title: before }]);
            yield* Effect.all([doors.sessions.shut, doors.tail.shut]);
            yield* create(S3);
            yield* lists.next(own(before));
            yield* settle;
            yield* script(doors, lists);
          }),
          { transcript: delivering(doors) },
        );
      }).pipe(Effect.scoped);

    const titlesSince = (seen: ReadonlyArray<Titles>, before: number) =>
      seen.slice(before).map((list) => list.map(({ title }) => title));

    it.effect(
      "has its own title when its input reaches the list through the tail before the sessions",
      () =>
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

    it.effect(
      "has its own title when its input reaches the list through the tail after the sessions",
      () =>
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

    it.effect(
      "has its own title when the tail brings the title entry of the session it replaced after the sessions",
      () =>
        scene((doors, { seen, next }) =>
          Effect.gen(function* () {
            const before = seen.length;
            yield* Actions.call(TranscriptApi.actions.write, {
              session: S1,
              entries: [{ kind: "title", key: "title", data: { title: "Dark mode" } }],
            });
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

    it.effect(
      "has no title while its inputs are notices, and the title of the input after them",
      () =>
        scene((doors, { seen, next }) =>
          Effect.gen(function* () {
            const before = seen.length;
            yield* replaced(null);
            yield* said(S1, "Job 7 is done", true);
            yield* said(S1, "Job 8 is done", true);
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

    it.effect(
      "sends no list again when a session without an input is made again under its id",
      () =>
        scene((doors, { seen }) =>
          Effect.gen(function* () {
            const before = seen.length;
            yield* remove(S3);
            yield* create(S3);
            yield* doors.sessions.open;
            yield* settle;
            expect(titlesSince(seen, before)).toStrictEqual([]);
          }),
        ),
    );

    for (const [name, text, notice] of [
      ["has no input", null, undefined],
      ["has only a notice for an input", "Job 7 is done", true],
    ] as const) {
      it.effect(
        `has no title when it ${name} and the tail brings the input of the session it replaced`,
        () =>
          scene(
            (doors, { seen, next }) =>
              Effect.gen(function* () {
                const before = seen.length;
                yield* said(S1, "Add a dark mode");
                yield* remove(S1);
                yield* create(S1);
                if (text !== null) yield* said(S1, text, notice);
                yield* doors.sessions.open;
                yield* settle;
                yield* doors.tail.open;
                yield* settle;
                expect(titlesSince(seen, before)).toStrictEqual([]);
                yield* said(S1, "Fix the login");
                yield* next(own("Fix the login"));
              }),
            null,
          ),
      );
    }

    it.effect(
      "does not list a session whose input the tail brings after the sessions saw it deleted",
      () =>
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
});
