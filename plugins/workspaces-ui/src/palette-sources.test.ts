// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { sessionsType, workspacesType } from "./api.ts";
import { SessionId } from "@usepico/transcript/api";
import { type DaemonFailed, PanelId } from "@usepico/ui/client";
import workspacesUi from "./ui.ts";
import { daemonDouble, sessionId, sessionIn, settled, titled, workspace } from "../test/tree.ts";

const harbor = workspace(1, "harbor");
const site = workspace(2, "website");

const ids = (n: number) => Array.from({ length: n }, (_, at) => sessionId(at + 1));
const letters = "123456789ABCDEFGHJKMNPQRS"
  .split("")
  .map((char) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${char}`));
const at = <A>(list: ReadonlyArray<A>, n: number) => {
  const found = list[n];
  if (found === undefined) throw new Error(`no item ${n}`);
  return found;
};
const row = (session: ReturnType<typeof sessionId>, end: number | null, running = false) => ({
  session,
  running,
  needsUser: false,
  end: end === null ? null : { seq: end, tag: "Done" as const },
});

describe("the Sessions source of the search box", () => {
  it.effect(
    "answers the five sessions used last, the newest first, and none that the Panel in use shows",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const all = ids(7);
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, all);
        yield* set.titles(all.map(titled));
        yield* set.states([
          row(at(all, 0), 90),
          row(at(all, 1), 10),
          row(at(all, 2), 50),
          row(at(all, 3), 70),
          row(at(all, 4), 20, true),
          row(at(all, 5), null),
          row(at(all, 6), 30),
        ]);
        yield* set.tabs([
          { feature: "pico/conversation-ui/conversation", props: { session: all[0] } },
        ]);
        const answer = yield* double.searched(sessionsType, "");
        expect(answer?.map(({ label }) => label)).toStrictEqual([
          "Title 5",
          "Title 4",
          "Title 3",
          "Title 7",
          "Title 2",
        ]);
        expect(answer?.[0]?.detail).toBe("harbor");
      }),
  );

  it.effect(
    "leaves out the session the Panel that asked shows, and not the one the Panel in use shows",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const all = ids(3);
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, all);
        yield* set.titles(all.map(titled));
        yield* set.states(all.map((session, n) => row(session, 10 + n)));
        const tab = (n: number) => ({
          feature: "pico/conversation-ui/conversation",
          props: { session: all[n] },
        });
        yield* set.tabs([tab(0)]);
        const labels = (answer: ReadonlyArray<{ readonly label: string }> | undefined) =>
          answer?.map(({ label }) => label);
        expect(
          labels(
            yield* double.searched(sessionsType, "", {
              panel: PanelId.make("right"),
              tabs: [tab(1)],
            }),
          ),
        ).toStrictEqual(["Title 3", "Title 1"]);
        expect(labels(yield* double.searched(sessionsType, ""))).toStrictEqual([
          "Title 3",
          "Title 2",
        ]);
      }),
  );

  it.effect("answers from the lists the window holds while pico sends no state of the loops", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a, b] = ids(2) as [ReturnType<typeof sessionId>, ReturnType<typeof sessionId>];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a, b]);
      yield* set.titles([a, b].map(titled));
      yield* double.searched(sessionsType, "title");
      yield* TestClock.adjust("3 seconds");
      yield* set.holdStates(true);
      const labels = (answer: ReadonlyArray<{ readonly label: string }> | undefined) =>
        answer?.map(({ label }) => label);
      const found = yield* Effect.forkScoped(double.searched(sessionsType, "title"));
      yield* settled(() => false, 60);
      expect(labels(yield* Fiber.join(found))).toHaveLength(2);
      const recent = yield* Effect.forkScoped(double.searched(sessionsType, ""));
      yield* settled(() => false, 60);
      expect(labels(yield* Fiber.join(recent))).toHaveLength(2);
    }),
  );

  it.effect("asks pico for the state of the loops once over the letters of one query", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a] = ids(1) as [ReturnType<typeof sessionId>];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a]);
      yield* set.titles([titled(a)]);
      yield* set.states([row(a, 4)]);
      const asked = () => double.subscribed.filter((name) => name === "pico/loop/states").length;
      yield* double.searched(sessionsType, "t");
      const afterFirst = asked();
      for (const query of ["ti", "tit"]) yield* double.searched(sessionsType, query);
      expect(asked()).toBe(afterFirst);
    }),
  );

  it.effect("lists no draft for an empty query, and finds one by what is typed", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a, b] = ids(2) as [ReturnType<typeof sessionId>, ReturnType<typeof sessionId>];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a]);
      yield* set.titles([a].map(titled));
      yield* set.states([row(a, 4)]);
      yield* double.drafts.begin(b, harbor.id);
      yield* double.drafts.update(b, (held) => ({ ...held, text: "Plan the ferry timetable" }));
      expect((yield* double.searched(sessionsType, ""))?.map(({ label }) => label)).toStrictEqual([
        "Title 1",
      ]);
      expect(
        (yield* double.searched(sessionsType, "ferry"))?.map(({ label }) => label),
      ).toStrictEqual(["Plan the ferry timetable"]);
    }),
  );

  it.effect("fails with the line of the failed list while the window holds none", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.set.workspacesFailure({ _tag: "Failed", message: "The lists are gone." });
      const failure = yield* Effect.flip(double.searched(sessionsType, "title"));
      expect(failure.message).toBe("The lists are gone.");
    }),
  );

  it.effect("says pico is not connected while pico is away and the window holds no list", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      yield* double.set.quiet(true);
      double.answer("pico/workspaces/list", () =>
        Effect.fail({ _tag: "Offline", reason: "not connected to pico/server yet" }),
      );
      for (const [type, query] of [
        [sessionsType, ""],
        [sessionsType, "title"],
        [workspacesType, "harbor"],
      ] as const) {
        const found = yield* Effect.forkScoped(Effect.flip(double.searched(type, query)));
        yield* settled(() => false, 60);
        const failure = yield* Fiber.join(found);
        expect(failure.message, `${type} ${query}`).toBe("pico is not connected.");
      }
    }),
  );

  it.effect("ignores a late offline answer once the list has come", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const probe = yield* Deferred.make<unknown, DaemonFailed>();
      yield* double.set.holdWorkspaces(true);
      yield* double.set.workspaces([harbor]);
      double.answer("pico/workspaces/list", () => Deferred.await(probe));
      const seen: Array<string> = [];
      yield* Effect.forkScoped(
        Stream.runForEach(double.searchStream(workspacesType, "harbor"), (items) =>
          Effect.sync(() => void seen.push(items.map(({ label }) => label).join(","))),
        ).pipe(
          Effect.catch((error) => Effect.sync(() => void seen.push(`error: ${error.message}`))),
        ),
      );
      yield* TestClock.adjust("150 millis");
      yield* settled(() => double.called.length > 0, 60);
      yield* double.set.holdWorkspaces(false);
      yield* settled(() => seen.length > 0, 60);
      yield* Deferred.fail(probe, { _tag: "Offline", reason: "not connected" } as DaemonFailed);
      yield* settled(() => false, 60);
      expect(seen).toStrictEqual([harbor.name]);
    }),
  );

  it.effect(
    "answers from the lists it holds while pico is away, with no such line and no call",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a] = ids(1) as [ReturnType<typeof sessionId>];
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a]);
        yield* set.titles([titled(a)]);
        yield* double.searched(sessionsType, "title");
        yield* double.set.quiet(true);
        double.answer("pico/workspaces/list", () =>
          Effect.fail({ _tag: "Offline", reason: "not connected to pico/server yet" }),
        );
        const sent: Array<ReadonlyArray<string>> = [];
        let ended = false;
        yield* Effect.forkScoped(
          Stream.runForEach(double.searchStream(sessionsType, "title"), (items) =>
            Effect.sync(() => void sent.push(items.map(({ label }) => label))),
          ).pipe(
            Effect.exit,
            Effect.tap(() => Effect.sync(() => void (ended = true))),
          ),
        );
        yield* settled(() => false, 60);
        expect(sent).toStrictEqual([["Title 1"]]);
        expect(ended).toBe(false);
        expect(double.called.filter(({ name }) => name === "pico/workspaces/list")).toStrictEqual(
          [],
        );
      }),
  );

  it.effect("finds sessions by the words typed, 20 at most, with the workspace beside each", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const all = letters;
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, all);
      yield* set.titles(
        all.map((session) => ({
          session,
          title: `Fix flaky layout ${session.at(-2)}${session.at(-1)}`,
        })),
      );
      yield* set.states([]);
      const answer = yield* double.searched(sessionsType, "layout");
      expect(answer?.length).toBe(20);
      expect(answer?.every(({ detail }) => detail === "harbor")).toBe(true);
      expect(answer?.[0]?.marks).toStrictEqual([[10, 16]]);
      expect((yield* double.searched(sessionsType, "harbor"))?.length).toBe(20);
    }),
  );

  it.effect(
    "leaves out archived sessions and the children of other sessions, as the sidebar does",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b, c] = ids(3) as [
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
        ];
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a, b, c]);
        yield* set.titles([a, b, c].map(titled));
        yield* set.children([{ parent: a, child: c }]);
        yield* set.states([{ ...row(b, 5), archived: true }, row(a, 1), row(c, 2)]);
        const answer = yield* double.searched(sessionsType, "title");
        expect(answer?.map(({ label }) => label)).toStrictEqual(["Title 1"]);
      }),
  );
});

describe("the archived sessions in the Sessions source of the search box", () => {
  const closed = workspace(3, "attic", true);
  const labels = (answer: ReadonlyArray<{ readonly label: string }> | undefined) =>
    answer?.map(({ label }) => label);
  // The newest list the source has sent once the window has had its time, as the archived sessions follow the others.
  const latest = (double: Effect.Success<typeof daemonDouble>, query: string) =>
    Effect.gen(function* () {
      let last = undefined as Effect.Success<ReturnType<typeof double.searched>>;
      const fiber = yield* Effect.forkScoped(
        Stream.runForEach(double.searchStream(sessionsType, query), (items) =>
          Effect.sync(() => void (last = items)),
        ),
      );
      yield* settled(() => false, 60);
      yield* Fiber.interrupt(fiber);
      return last;
    });

  it.effect(
    "lists an archived session after the others that match, with its workspace and Archived, whatever its use",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [warm, review] = ids(2) as [
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
        ];
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [warm, review]);
        yield* set.titles([
          { session: warm, title: "Warm the cache at start" },
          { session: review, title: "Review the cache change" },
        ]);
        yield* set.states([{ ...row(review, 90), archived: true }, row(warm, 10)]);
        const answer = yield* latest(double, "cache");
        expect(answer?.map(({ label, detail }) => [label, detail])).toStrictEqual([
          ["Warm the cache at start", "harbor"],
          ["Review the cache change", "harbor · Archived"],
        ]);
        expect(answer?.[1]?.marks).toStrictEqual([[11, 16]]);
      }),
  );

  it.effect("does not let archived sessions push the others out of the 20 rows", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const open = letters.slice(0, 20);
      const archived = letters.slice(20);
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, letters);
      yield* set.titles(letters.map((session) => ({ session, title: `cache ${session.at(-1)}` })));
      yield* set.states([
        ...open.map((session) => row(session, 1)),
        ...archived.map((session) => ({ ...row(session, 99), archived: true })),
      ]);
      const answer = yield* latest(double, "cache");
      expect(answer).toHaveLength(20);
      expect(answer?.some(({ detail }) => detail?.endsWith("Archived"))).toBe(false);
      yield* set.states([
        ...open.slice(0, 18).map((session) => row(session, 1)),
        ...[...open.slice(18), ...archived].map((session) => ({
          ...row(session, 99),
          archived: true,
        })),
      ]);
      const mixed = yield* latest(double, "cache");
      expect(mixed?.map(({ detail }) => detail)).toStrictEqual([
        ...Array.from({ length: 18 }, () => "harbor"),
        "harbor · Archived",
        "harbor · Archived",
      ]);
    }),
  );

  it.effect("lists no archived session for an empty query, and none for the word archived", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a, b] = ids(2) as [ReturnType<typeof sessionId>, ReturnType<typeof sessionId>];
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a, b]);
      yield* set.titles([a, b].map(titled));
      yield* set.states([{ ...row(b, 5), archived: true }, row(a, 1)]);
      expect(labels(yield* latest(double, ""))).toStrictEqual(["Title 1"]);
      expect(yield* latest(double, "archived")).toStrictEqual([]);
      expect(yield* latest(double, "harbor")).toHaveLength(2);
    }),
  );

  it.effect(
    "matches an archived session on its title and a real workspace name, not on the words it shows",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b] = ids(2) as [ReturnType<typeof sessionId>, ReturnType<typeof sessionId>];
        yield* set.workspaces([harbor]);
        yield* set.members(harbor.id, [a]);
        yield* set.titles([a, b].map(titled));
        yield* set.states([row(a, 1), { ...row(b, 2), archived: true }]);
        expect(labels(yield* latest(double, "workspace"))).toStrictEqual([]);
        expect(labels(yield* latest(double, "no workspace"))).toStrictEqual([]);
        expect(labels(yield* latest(double, "title 2"))).toStrictEqual(["Title 2"]);
      }),
  );

  it.effect("reads the archived workspaces once while the next letters are typed", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a, b] = ids(2) as [ReturnType<typeof sessionId>, ReturnType<typeof sessionId>];
      yield* set.workspaces([harbor, closed]);
      yield* set.members(harbor.id, [a]);
      yield* set.members(closed.id, [b]);
      yield* set.titles([a, b].map(titled));
      yield* set.states([row(a, 1), { ...row(b, 2), archived: true }]);
      const reads = () =>
        double.subscribed.filter((name) => name === "pico/workspaces/sessions").length;
      expect(labels(yield* latest(double, "titl"))).toStrictEqual(["Title 1", "Title 2"]);
      const first = reads();
      for (const query of ["title", "title ", "title 2"]) yield* latest(double, query);
      expect(reads()).toBe(first);
      expect(labels(yield* latest(double, "title 2"))).toStrictEqual(["Title 2"]);
      expect(labels(yield* double.searched(sessionsType, "title"))).toStrictEqual([
        "Title 1",
        "Title 2",
      ]);
    }),
  );

  it.effect(
    "finds an archived session of an archived workspace and one in no workspace by its title, not a child",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b, c, d] = ids(4) as [
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
        ];
        yield* set.workspaces([harbor, closed]);
        yield* set.members(harbor.id, [a]);
        yield* set.members(closed.id, [b]);
        yield* set.titles([a, b, c, d].map(titled));
        yield* set.children([{ parent: c, child: d }]);
        yield* set.states([
          row(a, 1),
          { ...row(b, 2), archived: true },
          { ...row(c, 3), archived: true },
          { ...row(d, 4), archived: true },
        ]);
        const answer = yield* latest(double, "title");
        expect(answer?.map(({ label, detail }) => [label, detail])).toStrictEqual([
          ["Title 1", "harbor"],
          ["Title 3", "No workspace · Archived"],
          ["Title 2", "attic · Archived"],
        ]);
        const opened = yield* answer?.[2]?.run ?? Effect.die("no row");
        expect(sessionIn((opened as { props: unknown }).props)).toBe(b);
        expect(labels(yield* latest(double, "attic"))).toStrictEqual(["Title 2"]);
      }),
  );

  it.effect(
    "lists the sessions that are not archived while the archived workspaces are not listed",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b, c] = ids(3) as [
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
        ];
        yield* set.closedWorkspaces("held");
        yield* set.workspaces([harbor, closed]);
        yield* set.members(harbor.id, [a, b]);
        yield* set.members(closed.id, [c]);
        yield* set.titles([a, b, c].map(titled));
        yield* set.states([
          row(a, 1),
          { ...row(b, 2), archived: true },
          { ...row(c, 3), archived: true },
        ]);
        expect(labels(yield* latest(double, "title"))).toStrictEqual(["Title 1"]);
        yield* set.closedWorkspaces("listed");
        yield* settled(() => false, 60);
        expect(labels(yield* latest(double, "title"))).toStrictEqual([
          "Title 1",
          "Title 3",
          "Title 2",
        ]);
      }),
  );

  it.effect(
    "lists the archived sessions of open workspaces, and the others no more, when the archived workspaces fail, and the others too once a second later pico lists them",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set } = double;
        const [a, b, c, d] = ids(4) as [
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
          ReturnType<typeof sessionId>,
        ];
        yield* set.closedWorkspaces("failed");
        yield* set.workspaces([harbor, closed]);
        yield* set.members(harbor.id, [a, b]);
        yield* set.members(closed.id, [c]);
        yield* set.titles([a, b, c, d].map(titled));
        yield* set.states([
          row(a, 1),
          { ...row(b, 2), archived: true },
          { ...row(c, 3), archived: true },
          { ...row(d, 4), archived: true },
        ]);
        expect(
          (yield* latest(double, "title"))?.map(({ label, detail }) => [label, detail]),
        ).toStrictEqual([
          ["Title 1", "harbor"],
          ["Title 2", "harbor · Archived"],
        ]);
        yield* set.closedWorkspaces("listed");
        yield* TestClock.adjust("1 second");
        yield* settled(() => false, 60);
        expect(labels(yield* latest(double, "title"))).toStrictEqual([
          "Title 1",
          "Title 4",
          "Title 3",
          "Title 2",
        ]);
      }),
  );
});

describe("the Workspaces source of the search box", () => {
  it.effect("answers nothing for an empty query, and finds a workspace by its name", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      yield* set.workspaces([harbor, site]);
      yield* Effect.forkScoped(Stream.runDrain(double.openers));
      expect(yield* double.searched(workspacesType, "")).toStrictEqual([]);
      const answer = yield* double.searched(workspacesType, "harb");
      expect(
        answer?.map(({ id, label, detail, marks }) => [id, label, detail, marks]),
      ).toStrictEqual([[harbor.id, "harbor", "New session", [[0, 4]]]]);
      expect((yield* double.searched(workspacesType, "new"))?.length).toBe(0);
    }),
  );

  it.effect("starts a new session in the workspace chosen, in the Panel in use", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set, drafts } = double;
      yield* set.workspaces([harbor, site]);
      yield* Effect.forkScoped(Stream.runDrain(double.openers));
      const [chosen] = (yield* double.searched(workspacesType, "web")) ?? [];
      const opened = yield* chosen?.run ?? Effect.die("no row");
      expect(opened?.where).toBe("tab");
      expect(opened?.focus).toBe(true);
      const session = sessionIn(opened?.props);
      expect((yield* drafts.of(session)).start?.workspace).toBe(site.id);
    }),
  );

  it.effect(
    "reuses the blank draft of the Panel that asked, and not the one the Panel in use shows",
    () =>
      Effect.gen(function* () {
        const double = yield* daemonDouble;
        const { set, drafts } = double;
        yield* set.workspaces([harbor, site]);
        yield* Effect.forkScoped(Stream.runDrain(double.openers));
        const [blank] = ids(1);
        if (blank === undefined) return yield* Effect.die("no id");
        yield* drafts.begin(blank, harbor.id);
        const shown = { feature: "pico/conversation-ui/conversation", props: { session: blank } };
        yield* set.tabs([shown]);
        const run = (asker?: {
          panel: ReturnType<typeof PanelId.make>;
          tabs: Array<typeof shown>;
        }) =>
          Effect.gen(function* () {
            const [chosen] = (yield* double.searched(workspacesType, "web", asker)) ?? [];
            return sessionIn((yield* chosen?.run ?? Effect.die("no row"))?.props);
          });
        const elsewhere = { panel: PanelId.make("right"), tabs: [] };
        expect(yield* run(elsewhere)).not.toBe(blank);
        expect(yield* run({ panel: PanelId.make("left"), tabs: [shown] })).toBe(blank);
        expect(yield* run()).toBe(blank);
      }),
  );

  it.effect("names the tab each row of the Sessions group opens", () =>
    Effect.gen(function* () {
      const double = yield* daemonDouble;
      const { set } = double;
      const [a] = ids(1);
      if (a === undefined) return yield* Effect.die("no id");
      yield* set.workspaces([harbor]);
      yield* set.members(harbor.id, [a]);
      yield* set.titles([titled(a)]);
      const [row] = (yield* double.searched(sessionsType, "title")) ?? [];
      expect(row?.tab).toStrictEqual({
        feature: "pico/conversation-ui/conversation",
        props: { session: a },
      });
    }),
  );
});

it.each(["sources", "new-tab"])(
  "lists its Sessions and Workspaces groups of the %s hook of the search box before the others",
  (hook) => {
    const listed = workspacesUi.hooks
      .filter((each) => each.hook === `pico/palette-ui/${hook}`)
      .flatMap(
        ({ run }) =>
          run([{ type: "acme/notes/notes", title: "Notes" }]) as ReadonlyArray<{
            type: string;
            title: string;
          }>,
      );
    expect(listed.map(({ type, title }) => [type, title])).toStrictEqual([
      ["pico/workspaces-ui/sessions", "Sessions"],
      ["pico/workspaces-ui/workspaces", "Workspaces"],
      ["acme/notes/notes", "Notes"],
    ]);
  },
);
