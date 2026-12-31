// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { parseMentions, writeMention } from "@usepico/mentions/api";
import { titleOf } from "@usepico/titles/api";
import type { Where } from "@usepico/mentions-ui/api";
import { SessionId, sessionMention } from "@usepico/transcript/api";
import workspacesUi from "./ui.ts";
import { sessionsType } from "./api.ts";
import { daemonDouble, sessionId, workspace } from "../test/tree.ts";

const harbor = workspace(1, "harbor");
const site = workspace(2, "website");
const ids = (n: number) => Array.from({ length: n }, (_, at) => sessionId(at + 1));
const where = (session: SessionId): Where => ({ session, workspace: null, started: true });
const outside = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T0");
const row = (session: SessionId, end: number) => ({
  session,
  running: false,
  needsUser: false,
  end: { seq: end, tag: "Done" as const },
});

const fileMarker = writeMention({
  label: "login.ts",
  type: "pico/files-tools/file",
  id: "/h/login.ts",
});

describe("the Sessions group of the @ list", () => {
  it.effect(
    "answers the sessions as their id, title and workspace, for the type its transcript expands",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a] = ids(1) as [SessionId];
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a]);
        yield* set.titles([{ session: a, title: "Plan the ferry timetable" }]);
        yield* set.states([row(a, 4)]);
        expect(yield* double.mentioned("", where(outside))).toStrictEqual([
          {
            type: sessionMention,
            id: a,
            label: "Plan the ferry timetable",
            detail: "harbor",
            marks: [],
          },
        ]);
        expect(yield* double.mentioned("ferry", where(outside))).toStrictEqual([
          {
            type: sessionMention,
            id: a,
            label: "Plan the ferry timetable",
            detail: "harbor",
            marks: [[9, 14]],
          },
        ]);
      }),
  );

  it.effect(
    "shows the five used last for an empty query, and leaves out the session written in, drafts, archived and child sessions",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const all = ids(9);
        const [first, , third, fourth, , sixth] = all;
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, all);
        yield* set.titles(all.map((session) => ({ session, title: `Title ${session.at(-1)}` })));
        yield* set.children([{ parent: sixth as SessionId, child: fourth as SessionId }]);
        yield* set.states([
          ...all.map((session, n) => row(session, 10 + n)),
          { ...row(third as SessionId, 50), archived: true },
        ]);
        const draft = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TA");
        yield* double.drafts.begin(draft, harbor.id);
        yield* double.drafts.update(draft, (held) => ({
          ...held,
          text: "Plan the ferry timetable",
        }));
        const answer = yield* double.mentioned("", where(first as SessionId));
        expect(answer?.map(({ label }) => label)).toStrictEqual([
          "Title 9",
          "Title 8",
          "Title 7",
          "Title 6",
          "Title 5",
        ]);
        expect(yield* double.mentioned("ferry", where(first as SessionId))).toStrictEqual([]);
        const searched = yield* double.mentioned("title", where(first as SessionId));
        expect(searched?.map(({ label }) => label)).toStrictEqual([
          "Title 9",
          "Title 8",
          "Title 7",
          "Title 6",
          "Title 5",
          "Title 2",
        ]);
      }),
  );

  it.effect("matches at most what the search box matches, in the same order", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const all = "123456789ABCDEFGHJKMNPQRS"
        .split("")
        .map((char) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${char}`));
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, all);
      yield* set.titles(all.map((session) => ({ session, title: `Fix layout ${session.at(-1)}` })));
      yield* set.states(all.map((session, n) => row(session, 100 - n)));
      const box = yield* double.searched(sessionsType, "layout");
      const list = yield* double.mentioned("layout", where(outside));
      expect(list?.length).toBe(20);
      expect(list?.map(({ id }) => id)).toStrictEqual(box?.map(({ id }) => id));
    }),
  );

  it.effect(
    "shows the label of a mention in a title, and sends a label that holds marker text as one valid marker",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b] = ids(2) as [SessionId, SessionId];
        const tricky = writeMention({
          label: fileMarker,
          type: "pico/files-tools/file",
          id: "/h/other.ts",
        });
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a, b]);
        yield* set.titles([
          { session: a, title: titleOf({ text: `Fix ${fileMarker} now` }) },
          { session: b, title: titleOf({ text: `Fix ${tricky} now` }) },
        ]);
        yield* set.states([row(a, 2), row(b, 1)]);
        const answer = (yield* double.mentioned("", where(outside))) ?? [];
        expect(answer[0]?.label).toBe("Fix @login.ts now");
        const sent = writeMention({
          label: answer[1]?.label ?? "",
          type: sessionMention,
          id: b,
        });
        expect(parseMentions(sent).map(({ type, id }) => ({ type, id }))).toStrictEqual([
          { type: sessionMention, id: b },
        ]);
      }),
  );

  it.effect(
    "cuts a long title to a label of 60 characters between graphemes, and finds a word past the cut",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b] = ids(2) as [SessionId, SessionId];
        const family = "\u{1F468}\u200D\u{1F469}\u200D\u{1F467}";
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a, b]);
        yield* set.titles([
          { session: a, title: `${"word ".repeat(15)}tide` },
          { session: b, title: `${"x".repeat(58)}${family}tail` },
        ]);
        yield* set.states([row(a, 2), row(b, 1)]);
        const recent = yield* double.mentioned("", where(outside));
        expect(recent?.map(({ label }) => label)).toStrictEqual([
          `${"word ".repeat(11)}word\u2026`,
          `${"x".repeat(58)}\u2026`,
        ]);
        expect(recent?.every(({ label }) => label.length <= 60)).toBe(true);
        const past = yield* double.mentioned("tide", where(outside));
        expect(past?.map(({ id }) => id)).toStrictEqual([a]);
        expect(past?.[0]?.marks).toStrictEqual([]);
        const inside = yield* double.mentioned("word", where(outside));
        const marks = inside?.[0]?.marks ?? [];
        expect(marks.length).toBeGreaterThan(0);
        expect(
          marks.every(([from, to]) => to <= (inside?.[0]?.label.length ?? 0) - 1 && from < to),
        ).toBe(true);
      }),
  );

  it.effect("clips the marks of a match that crosses the cut to the label", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a] = ids(1) as [SessionId];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a]);
      yield* set.titles([{ session: a, title: `${"a".repeat(57)}wordtail${"b".repeat(10)}` }]);
      yield* set.states([row(a, 1)]);
      const [found] = (yield* double.mentioned("wordtail", where(outside))) ?? [];
      expect(found?.label).toBe(`${"a".repeat(57)}wo\u2026`);
      expect(found?.marks).toStrictEqual([[57, 59]]);
    }),
  );

  it.effect("fails with the line of the failed list while the window holds none", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.set.workspacesFailure({ _tag: "Failed", message: "The lists are gone." });
      const failure = yield* Effect.flip(double.mentioned("title", where(outside)));
      expect(failure.message).toBe("The lists are gone.");
    }),
  );

  it.effect("tells two sessions of one title and workspace apart by when each was started", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const early = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
      const later = SessionId.make("01KEVDNA006WS0A7AS7VS1T4T2");
      const other = SessionId.make("01KFVDNA006WS0A7AS7VS1T4T3");
      yield* set.workspaces([harbor, site]);
      yield* set.members(harbor.id, [early, later]);
      yield* set.members(site.id, [other]);
      yield* set.titles(
        [early, later, other].map((session) => ({ session, title: "Dock lights" })),
      );
      yield* set.states([row(early, 1), row(later, 2), row(other, 3)]);
      yield* TestClock.setTime(Date.parse("2027-06-01T00:00:00Z"));
      const answer = yield* double.mentioned("", where(outside));
      const detailOf = (id: SessionId) => answer?.find((one) => one.id === id)?.detail;
      expect(detailOf(other)).toBe("website");
      expect(detailOf(early)).toMatch(/^harbor \u00b7 Created \d+w ago$/u);
      expect(detailOf(later)).toMatch(/^harbor \u00b7 Created \d+w ago$/u);
      expect(detailOf(early)).not.toBe(detailOf(later));
    }),
  );

  it.effect("tells two sessions started in the same minute apart too", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a, b] = ids(2) as [SessionId, SessionId];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a, b]);
      yield* set.titles([a, b].map((session) => ({ session, title: "Dock lights" })));
      yield* set.states([row(a, 1), row(b, 2)]);
      const answer = yield* double.mentioned("", where(outside));
      expect(new Set(answer?.map(({ detail }) => detail)).size).toBe(2);
    }),
  );

  it("lists its group fourth to third in the hook, with order 3", () => {
    const listed = workspacesUi.hooks
      .filter((each) => each.hook === "pico/mentions-ui/sources")
      .flatMap(
        ({ run }) => run([]) as ReadonlyArray<{ type: string; title: string; order: number }>,
      );
    expect(listed).toStrictEqual([
      { type: "pico/workspaces-ui/session-mentions", title: "Sessions", order: 3 },
    ]);
  });
});
