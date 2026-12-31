// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { conversationAt } from "@usepico/conversation-ui/api";
import historyUi from "./ui.ts";
import { answerFor, finished, hit, picoDouble, session } from "../test/history.ts";

const rowsOf = (exit: Exit.Exit<Option.Option<ReadonlyArray<unknown>>, unknown>) =>
  Exit.isSuccess(exit) ? Option.getOrUndefined(exit.value) : undefined;

describe("the Messages group of the search box", () => {
  it.effect("asks pico/history for nothing while the query is empty", () =>
    Effect.gen(function* () {
      const double = yield* picoDouble;
      const exit = yield* answerFor(double, "  ");
      expect(rowsOf(exit)).toStrictEqual([]);
      expect(double.state.searches).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each message the words are in, as its snippet with the words marked beside the title of its session, and opens the session at that message where it is shown already",
    () =>
      Effect.gen(function* () {
        const double = yield* picoDouble;
        yield* double.setTitles([
          { session: session(1), title: "Fix flaky layout test" },
          { session: session(2), title: null },
        ]);
        double.state.hits = [
          hit(1, 140, "…the tide table is wrong", [[4, 8]]),
          hit(2, 205, "潮汐表 is wrong", [[0, 3]]),
        ];
        const rows = rowsOf(yield* answerFor(double, "tide")) as ReadonlyArray<{
          id: string;
          label: string;
          detail: string;
          marks: unknown;
          run: Effect.Effect<unknown>;
        }>;
        expect(
          rows.map(({ id, label, detail, marks }) => [id, label, detail, marks]),
        ).toStrictEqual([
          ["140", "…the tide table is wrong", "Fix flaky layout test", [[4, 8]]],
          ["205", "潮汐表 is wrong", "New session", [[0, 3]]],
        ]);
        expect(yield* rows[1]?.run ?? Effect.die("no row")).toStrictEqual(
          conversationAt({ session: session(2) as never, seq: 205 as never }),
        );
        expect(yield* rows[0]?.run ?? Effect.die("no row")).toStrictEqual({
          feature: "pico/conversation-ui/conversation",
          props: { session: session(1) },
          where: "reveal",
          at: { seq: 140 },
        });
        expect(double.state.searches).toStrictEqual([{ query: "tide", limit: 10 }]);
      }).pipe(Effect.scoped),
  );

  it.effect("adds Archived to the title of a message whose session is archived", () =>
    Effect.gen(function* () {
      const double = yield* picoDouble;
      yield* double.setTitles([
        { session: session(1), title: "Review the cache change" },
        { session: session(2), title: "Warm the cache at start" },
      ]);
      yield* double.setArchived([session(1)]);
      double.state.hits = [
        hit(1, 140, "…the cache drops", [[4, 9]]),
        hit(2, 205, "cache", [[0, 5]]),
      ];
      const rows = rowsOf(yield* answerFor(double, "cache")) as ReadonlyArray<{ detail: string }>;
      expect(rows.map(({ detail }) => detail)).toStrictEqual([
        "Review the cache change · Archived",
        "Warm the cache at start",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the child sessions out of the search, before the rows are counted", () =>
    Effect.gen(function* () {
      const double = yield* picoDouble;
      yield* double.setChildren([session(7), session(8)]);
      yield* answerFor(double, "tide");
      expect(double.state.searches).toStrictEqual([
        { query: "tide", limit: 10, exceptSessions: [session(7), session(8)] },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "searches all sessions when the list of children fails or does not come within half a second",
    () =>
      Effect.gen(function* () {
        const failing = yield* picoDouble;
        yield* failing.setChildren({ _tag: "Failed", message: "no such action", invalid: true });
        yield* answerFor(failing, "tide");
        expect(failing.state.searches).toStrictEqual([{ query: "tide", limit: 10 }]);

        const quiet = yield* picoDouble;
        yield* quiet.setChildren("quiet");
        const exit = yield* answerFor(quiet, "tide");
        expect(rowsOf(exit)).toStrictEqual([]);
        expect(quiet.state.searches).toStrictEqual([{ query: "tide", limit: 10 }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks for the children and the titles again at the next connection after their lists failed",
    () =>
      Effect.gen(function* () {
        const double = yield* picoDouble;
        const down = { _tag: "Offline", reason: "pico/server is not running" } as const;
        yield* double.setChildren(down);
        yield* double.setTitles(down);
        double.state.hits = [hit(1, 140, "tide", [[0, 4]])];
        const before = rowsOf(yield* answerFor(double, "tide")) as ReadonlyArray<{
          detail?: string;
        }>;
        expect(before.map((row) => row.detail)).toStrictEqual([undefined]);

        yield* double.setChildren([session(7)]);
        yield* double.setTitles([{ session: session(1), title: "Fix flaky layout test" }]);
        yield* double.reconnect;
        const after = rowsOf(yield* answerFor(double, "tide")) as ReadonlyArray<{
          detail?: string;
        }>;
        expect(after.map((row) => row.detail)).toStrictEqual(["Fix flaky layout test"]);
        expect(double.state.searches.at(-1)).toStrictEqual({
          query: "tide",
          limit: 10,
          exceptSessions: [session(7)],
        });
      }).pipe(Effect.scoped),
  );

  it.effect("calls pico/history once after ten letters typed 30 ms apart, for the last query", () =>
    Effect.gen(function* () {
      const double = yield* picoDouble;
      const word = "harbor tide";
      let running = yield* Effect.forkScoped(
        Effect.exit(Stream.runHead(double.source.search("h"))),
      );
      for (let n = 2; n <= 10; n++) {
        for (let tick = 0; tick < 6; tick++)
          yield* Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis"));
        yield* Fiber.interrupt(running);
        running = yield* Effect.forkScoped(
          Effect.exit(Stream.runHead(double.source.search(word.slice(0, n)))),
        );
      }
      yield* finished(running);
      expect(double.state.searches).toStrictEqual([{ query: "harbor tid", limit: 10 }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "says that pico is not connected, or what pico/history failed with, as a line for the person",
    () =>
      Effect.gen(function* () {
        const double = yield* picoDouble;
        double.state.failure = { _tag: "Offline", reason: "pico/server is not running" };
        const offline = yield* answerFor(double, "tide");
        expect(Exit.isFailure(offline) ? String(offline.cause) : "").toContain(
          "pico is not connected.",
        );
        double.state.failure = { _tag: "Failed", message: "the index is being rebuilt" };
        const failed = yield* answerFor(double, "tide");
        expect(Exit.isFailure(failed) ? String(failed.cause) : "").toContain(
          "the index is being rebuilt",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("answers no rows when nothing matches", () =>
    Effect.gen(function* () {
      const double = yield* picoDouble;
      expect(rowsOf(yield* answerFor(double, "zzz"))).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );

  it("lists its group of the search box after the others", () => {
    const listed = historyUi.hooks
      .filter(({ hook }) => hook === "pico/palette-ui/sources")
      .flatMap(
        ({ run }) =>
          run([{ type: "acme/notes/notes", title: "Notes" }]) as ReadonlyArray<{
            type: string;
            title: string;
          }>,
      );
    expect(listed.map(({ type, title }) => [type, title])).toStrictEqual([
      ["acme/notes/notes", "Notes"],
      ["pico/history-ui/messages", "Messages"],
    ]);
  });
});
