// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { s1 } from "@usepico/conversation-ui/testing";
import { EntriesFailed } from "@usepico/ui/client";
import {
  daemonDouble,
  entry,
  idle,
  reply,
  said,
  show,
  type UnreadRow,
  view,
} from "../../test/conversation.ts";

describe("what the conversation reports to pico/unread", () => {
  const start = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    yield* daemon.commit([said("fix it", 1_000), reply(2_000, [{ type: "text", text: "Fixed." }])]);
    const run = entry(s1, "run-end", { _tag: "Done" }, null, 3_000);
    yield* daemon.commit([run]);
    const { element } = yield* show(daemon, s1);
    yield* idle;
    const sight = yield* view(element);
    const row = (mark: UnreadRow["mark"], readThrough = 100): UnreadRow => ({
      session: s1,
      mark,
      readThrough,
    });
    return { daemon, sight, row, last: run.seq };
  });

  it.effect(
    "reports the newest entry, one no row draws too, once the window is in front and the end of the conversation is in view",
    () =>
      Effect.gen(function* () {
        const { daemon, sight, row, last } = yield* start;
        yield* sight.front(false);
        yield* daemon.unread([row("unread")]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* sight.front(true);
        yield* idle;
        expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reports a failed session too, and once for what it holds however often the user looks",
    () =>
      Effect.gen(function* () {
        const { daemon, sight, row, last } = yield* start;
        yield* daemon.unread([row("failed")]);
        yield* idle;
        yield* sight.front(false);
        yield* sight.front(true);
        yield* sight.show(false);
        yield* sight.show(true);
        expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "reports nothing while the window is hidden, and when the position is already at the newest entry",
    () =>
      Effect.gen(function* () {
        const { daemon, sight, row, last } = yield* start;
        yield* sight.show(false);
        yield* daemon.unread([row("unread")]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* daemon.unread([row("unread", last)]);
        yield* sight.show(true);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* daemon.unread([row("unread")]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
      }).pipe(Effect.scoped),
  );

  it.effect("waits until the conversation is scrolled to its end", () =>
    Effect.gen(function* () {
      const { daemon, sight, row, last } = yield* start;
      yield* sight.scrollTo(false);
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      yield* sight.scrollTo(true);
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect("waits while a page, a tab or a Space hides the conversation", () =>
    Effect.gen(function* () {
      const { daemon, sight, row, last } = yield* start;
      yield* sight.hide(true);
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      yield* sight.hide(false);
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect("reports nothing for a session that needs the user or runs, or has no mark", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.unread([row("needs you")]);
      yield* idle;
      yield* daemon.unread([row("running")]);
      yield* idle;
      yield* daemon.unread([]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect("reports the entries that arrive while the mark stays, one report for each batch", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.unread([row("unread")]);
      yield* idle;
      const next = reply(4_000, [{ type: "text", text: "More." }]);
      yield* daemon.commit([next]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([
        { session: s1, through: last },
        { session: s1, through: next.seq },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends a report that found pico away when the same list comes again", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.failReads({ _tag: "Offline", reason: "pico/server stopped" });
      yield* daemon.unread([row("unread")]);
      yield* idle;
      yield* daemon.failReads(null);
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect("reports nothing, and calls nothing, with pico/unread off", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.unread({ _tag: "Failed", message: "no such action", invalid: true });
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      expect(daemon.subscribed).not.toContain("pico/loop/states");
      yield* daemon.unread([row("unread")]);
      yield* daemon.connect;
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends a report that found pico away when the list comes anew at the next connection, if the user still sees the conversation",
    () =>
      Effect.gen(function* () {
        const { daemon, sight, row, last } = yield* start;
        yield* daemon.failReads({ _tag: "Offline", reason: "pico/server stopped" });
        yield* daemon.unread([row("unread")]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* daemon.failReads(null);
        yield* sight.front(false);
        yield* daemon.unread([row("unread", 50)]);
        yield* idle;
        expect(daemon.reads).toStrictEqual([]);
        yield* sight.front(true);
        yield* idle;
        expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
      }).pipe(Effect.scoped),
  );

  it.effect("reports again at the next connection once pico/unread is on, after it was off", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.unread({ _tag: "Failed", message: "no such action", invalid: true });
      yield* idle;
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      yield* daemon.connect;
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "reports once pico/unread is on, when pico restarts before the first list of sessions of the failed connection comes",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([said("fix it", 1_000)]);
        const run = entry(s1, "run-end", { _tag: "Done" }, null, 3_000);
        yield* daemon.commit([run]);
        yield* daemon.firstList.close;
        yield* daemon.unread({ _tag: "Failed", message: "no such action", invalid: true });
        const { element } = yield* show(daemon, s1);
        const sight = yield* view(element);
        yield* sight.front(true);
        yield* idle;
        yield* daemon.unread([{ session: s1, mark: "unread", readThrough: 100 }]);
        yield* daemon.firstList.open;
        yield* idle;
        expect(daemon.reads).toStrictEqual([{ session: s1, through: run.seq }]);
      }).pipe(Effect.scoped),
  );

  it.effect("reports again at the next connection after a failure that is not invalid", () =>
    Effect.gen(function* () {
      const { daemon, row, last } = yield* start;
      yield* daemon.unread({ _tag: "Failed", message: "interrupted", mayHaveRun: true });
      yield* idle;
      yield* daemon.unread([row("unread")]);
      yield* daemon.connect;
      yield* idle;
      expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "sends again a report whose failure arrives after the list of the next connection",
    () =>
      Effect.gen(function* () {
        const { daemon, row, last } = yield* start;
        yield* daemon.failReads({ _tag: "Offline", reason: "pico/server stopped" });
        yield* daemon.reading.close;
        yield* daemon.unread([row("unread")]);
        yield* idle;
        yield* daemon.failReads(null);
        yield* daemon.unread([row("unread")]);
        yield* idle;
        yield* daemon.reading.open;
        yield* idle;
        expect(daemon.reads).toStrictEqual([{ session: s1, through: last }]);
      }).pipe(Effect.scoped),
  );

  it.effect("reports nothing while the rows are not drawn, however the user last looked", () =>
    Effect.gen(function* () {
      const { daemon, row } = yield* start;
      yield* daemon.end(EntriesFailed.Deleted());
      yield* idle;
      yield* daemon.unread([row("unread")]);
      yield* idle;
      expect(daemon.reads).toStrictEqual([]);
      const control = yield* start;
      yield* control.daemon.unread([control.row("unread")]);
      yield* idle;
      expect(control.daemon.reads).toStrictEqual([{ session: s1, through: control.last }]);
    }).pipe(Effect.scoped),
  );
});
