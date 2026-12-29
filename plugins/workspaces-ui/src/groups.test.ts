// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as DateTime from "effect/DateTime";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Html from "effect/ui/html/Html";
import { warningsInto } from "@usepico/kernel/testing";
import { SessionId } from "@usepico/transcript/api";
import { type UiHook, UiPlugin } from "@usepico/ui/client";
import { type Group, type Listed, SessionRow, WorkspacesUi } from "./api.ts";
import { withDraftsBack } from "./groups.ts";
import {
  click,
  daemonDouble,
  Device,
  newDevice,
  Plugins,
  send,
  sessionId,
  settled,
  marksOf,
  show,
  stored,
  titled,
  treeOf,
} from "../test/tree.ts";
import { demo, rowOf, s0, s1 } from "../test/menus.ts";

const [s2, s3] = [sessionId(2), sessionId(3)];

const record = (id: SessionId, extra: Partial<Listed> = {}): Listed => ({
  id,
  title: `Title ${id.at(-1)}`,
  created: 1,
  mark: null,
  workspace: null,
  draft: false,
  ...extra,
});
const group = (id: string, ...sessions: ReadonlyArray<Listed>): Group => ({
  id,
  title: id,
  sessions,
});

const ran = (
  value: ReadonlyArray<Group>,
  ...plugins: ReadonlyArray<{ name: string; hooks: ReadonlyArray<UiHook.Handler> }>
) =>
  Effect.gen(function* () {
    const warnings: Array<string> = [];
    const loaded = {
      changes: Stream.succeed<UiPlugin.Contributions>({
        handlers: plugins.flatMap(({ name, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }),
    };
    const run = yield* WorkspacesUi.hooks.groups.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, loaded),
    );
    const [out = []] = yield* run(Stream.succeed(value)).pipe(
      Stream.take(1),
      Stream.runCollect,
      Effect.provide(warningsInto(warnings)),
    );
    return {
      value: out.map(({ id, sessions }) => [id, ...sessions.map((s) => s.id.at(-1))]),
      warnings,
    };
  });

const plugin = (name: string, ...hooks: ReadonlyArray<UiHook.Handler>) => ({ name, hooks });
const extend = (handler: (all: ReadonlyArray<Group>) => ReadonlyArray<Group>) =>
  WorkspacesUi.hooks.groups.on("extend", handler);

const value = [
  group("pico/workspaces-ui/unplaced", record(s0)),
  group("w", record(s1), record(s2)),
];

describe("the groups hook", () => {
  it.effect(
    "lets a handler reorder, rename, drop, split and merge groups, move sessions and leave one out, and add a group under its own plugin name",
    () =>
      Effect.gen(function* () {
        const { value: out, warnings } = yield* ran(
          value,
          plugin(
            "acme/pins-ui",
            extend((all) => [
              group("acme/pins-ui/pinned", record(s2)),
              ...all.map((each) => ({
                ...each,
                title: "renamed",
                sessions: each.sessions.filter(({ id }) => id !== s2).toReversed(),
              })),
            ]),
          ),
        );
        expect(out).toStrictEqual([
          ["acme/pins-ui/pinned", "2"],
          ["pico/workspaces-ui/unplaced", "0"],
          ["w", "1"],
        ]);
        expect(warnings).toStrictEqual([]);
      }),
  );

  const bad = (
    why: string,
    handler: (all: ReadonlyArray<Group>) => ReadonlyArray<Group>,
    expected: string,
  ) =>
    it.effect(
      `skips a handler that ${why}, names its plugin in the warning, and goes on without it`,
      () =>
        Effect.gen(function* () {
          const { value: out, warnings } = yield* ran(
            value,
            plugin("acme/bad-ui", extend(handler)),
            plugin(
              "acme/good-ui",
              WorkspacesUi.hooks.groups.on("filter", (all) => all.slice(0, 1)),
            ),
          );
          expect(out).toStrictEqual([["pico/workspaces-ui/unplaced", "0"]]);
          expect(warnings).toHaveLength(1);
          expect(warnings[0]).toContain("acme/bad-ui");
          expect(warnings[0]).toContain(expected);
        }),
    );

  bad(
    "throws",
    () => {
      throw new Error("no pins");
    },
    "no pins",
  );
  bad("returns data the schema rejects", () => [{ id: "acme/bad-ui/x" } as never], "schema");
  bad(
    "adds a group outside its own plugin name",
    (all) => [...all, group("acme/other-ui/pinned")],
    "acme/other-ui/pinned, which is outside acme/bad-ui/",
  );
  bad(
    "lists a group twice",
    (all) => [...all, ...all.slice(0, 1)],
    "the group pico/workspaces-ui/unplaced twice",
  );
  bad(
    "lists a session in two groups",
    (all) => [...all, group("acme/bad-ui/again", record(s0))],
    "session 01KDVDNA006WS0A7AS7VS1T4T0 twice",
  );
  bad(
    "lists a session that was not in the value it got",
    (all) => [...all, group("acme/bad-ui/ghost", record(s3))],
    "was not in the value it got",
  );
  bad(
    "changes a session",
    (all) =>
      all.map((each) => ({
        ...each,
        sessions: each.sessions.map((s) => ({ ...s, title: "other" })),
      })),
    "changed the session",
  );
  bad(
    "marks a session as a draft",
    (all) =>
      all.map((each) => ({ ...each, sessions: each.sessions.map((s) => ({ ...s, draft: true })) })),
    "changed the session",
  );
});

describe("a draft that the handlers left out", () => {
  const draft = record(s3, { draft: true });
  const original = [group("w", draft, record(s1)), group("x", record(s2))];

  it("comes back at the top of its own group while that group is still there", () => {
    expect(
      withDraftsBack(original, [group("w", record(s1))]).map(({ id, sessions }) => [
        id,
        sessions.map((s) => s.id),
      ]),
    ).toStrictEqual([["w", [s3, s1]]]);
  });

  it("comes back in its group's heading put back on top when the group is gone", () => {
    expect(
      withDraftsBack(original, [group("x", record(s2))]).map(({ id, sessions }) => [
        id,
        sessions.map((s) => s.id),
      ]),
    ).toStrictEqual([
      ["w", [s3]],
      ["x", [s2]],
    ]);
  });

  it("leaves the value as it is when every draft is there", () => {
    const out = [group("x", record(s2), draft)];
    expect(withDraftsBack(original, out)).toBe(out);
  });
});

const created = (day: number, n: number) => {
  const alphabet = "0123456789ABCDEFGHJKMNPQRSTVWXYZ";
  let time = Date.UTC(2025, 0, day);
  let head = "";
  for (let at = 0; at < 10; at++) {
    head = alphabet[time % 32] + head;
    time = Math.floor(time / 32);
  }
  return Schema.decodeSync(SessionId)(`${head}6WS0A7AS7VS1T4T${n}`.padEnd(26, "0"));
};

const byDay = (name: string) =>
  plugin(
    name,
    extend((all) => {
      const sessions = all
        .flatMap((each) => each.sessions)
        .toSorted((a, b) => b.created - a.created);
      const days = Map.groupBy(sessions, ({ created }) =>
        DateTime.formatIso(DateTime.makeUnsafe(created)).slice(0, 10),
      );
      return [...days].map(([day, list]) => ({ ...group(`${name}/${day}`, ...list), title: day }));
    }),
  );

const pinned = (name: string, ...ids: ReadonlyArray<SessionId>) =>
  plugin(
    name,
    extend((all) => {
      const pins = all.flatMap((each) => each.sessions).filter(({ id }) => ids.includes(id));
      return [
        { id: `${name}/pinned`, title: "Pinned", sessions: pins },
        ...all.map((each) => ({
          ...each,
          sessions: each.sessions.filter(({ id }) => !ids.includes(id)),
        })),
      ];
    }),
  );

const loadedWith = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  plugins.map(({ name, hooks }) => ({ api: { name }, hooks }));

const withPlugins = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.provideService(
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1, s2]);
      yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
      return daemon;
    }),
    Plugins,
    loadedWith(...plugins),
  );

const titlesOf = (element: Parameters<typeof treeOf>[0]) => treeOf(element);

describe("the session tree with a plugin's groups", () => {
  it.effect(
    "shows two pinned sessions on top, and follows a session that is made, titled, archived or deleted",
    () =>
      Effect.gen(function* () {
        const daemon = yield* withPlugins(pinned("acme/pins-ui", s2, s0));
        const element = yield* show(daemon.layer);
        yield* settled(() => titlesOf(element).length === 2);
        expect(titlesOf(element)).toStrictEqual([
          ["Pinned", "Title 0", "Title 2"],
          ["demo", "Title 1"],
        ]);
        expect(element.querySelectorAll("section")[0]?.querySelector("h2 svg")).toBeNull();
        expect(element.querySelectorAll("section")[1]?.querySelector("h2 svg")).not.toBeNull();

        yield* daemon.set.titles([
          titled(s0),
          titled(s1),
          titled(s2),
          { session: s3, title: "Fresh" },
        ]);
        yield* daemon.set.members(demo.id, [s0, s1, s2, s3]);
        yield* settled(() => String(titlesOf(element)[1]) === "demo,Title 1,Fresh");
        expect(titlesOf(element)[1]).toStrictEqual(["demo", "Title 1", "Fresh"]);

        yield* daemon.set.titles([
          titled(s0),
          { session: s1, title: "Renamed" },
          titled(s2),
          { session: s3, title: "Fresh" },
        ]);
        yield* settled(() => String(titlesOf(element)[1]) === "demo,Renamed,Fresh");

        yield* daemon.set.states([
          { session: s3, running: false, needsUser: false, archived: true },
        ]);
        yield* settled(() => String(titlesOf(element)[1]) === "demo,Renamed");
        yield* daemon.set.members(demo.id, [s0, s2]);
        yield* settled(() => String(titlesOf(element)[1]) === "demo");
        expect(titlesOf(element)).toStrictEqual([["Pinned", "Title 0", "Title 2"], ["demo"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws the list while pico/unread has not answered, then the marks, and never shows an archived session",
    () =>
      Effect.gen(function* () {
        const daemon = yield* withPlugins(pinned("acme/pins-ui", s2));
        yield* daemon.set.holdUnread(true);
        const element = yield* show(daemon.layer);
        yield* settled(() => titlesOf(element).length === 2);
        expect(titlesOf(element)).toStrictEqual([
          ["Pinned", "Title 2"],
          ["demo", "Title 0", "Title 1"],
        ]);
        expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([null, null, null]);
        yield* daemon.set.unread([{ session: s1, mark: "unread", readThrough: 0 }]);
        yield* daemon.set.holdUnread(false);
        yield* settled(() => marksOf(element).some(({ mark }) => mark === "unread"));
        expect(marksOf(element).map(({ mark }) => mark)).toStrictEqual([null, null, "unread"]);
      }).pipe(Effect.scoped),
  );

  it.effect("waits for the archived ids, so that an archived session is never drawn", () =>
    Effect.gen(function* () {
      const daemon = yield* withPlugins(pinned("acme/pins-ui", s2));
      yield* daemon.set.states([{ session: s0, running: false, needsUser: false, archived: true }]);
      yield* daemon.set.holdStates(true);
      const element = yield* show(daemon.layer);
      yield* settled(() => treeOf(element).length > 0, 50);
      expect(treeOf(element)).toStrictEqual([]);
      yield* daemon.set.holdStates(false);
      yield* settled(() => treeOf(element).length === 2);
      expect(treeOf(element)).toStrictEqual([
        ["Pinned", "Title 2"],
        ["demo", "Title 1"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "starts again while pico is away with the saved lists grouped by the hook, and keeps the text of a draft off the device",
    () =>
      Effect.gen(function* () {
        const device = yield* newDevice;
        yield* Effect.gen(function* () {
          const first = yield* withPlugins(pinned("acme/pins-ui", s2));
          const element = yield* show(first.layer);
          yield* settled(() => titlesOf(element).length === 2);
          yield* first.drafts.begin(s3, demo.id);
          yield* first.drafts.update(s3, (draft) => ({ ...draft, text: "my secret words" }));
          yield* settled(() => element.querySelectorAll("nav li").length === 4);
          yield* settled(() => false, 200);
        }).pipe(Effect.provideService(Device, device), Effect.scoped);
        expect(JSON.stringify(yield* stored(device))).not.toContain("secret");
        expect(Object.keys(yield* stored(device)).length).toBeGreaterThan(0);

        const second = yield* withPlugins(pinned("acme/pins-ui", s2)).pipe(
          Effect.provideService(Device, device),
        );
        yield* second.set.quiet(true);
        const element = yield* show(second.layer);
        yield* settled(() => titlesOf(element).length === 2);
        expect(titlesOf(element)).toStrictEqual([
          ["Pinned", "Title 2"],
          ["demo", "Title 0", "Title 1"],
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("groups by day and follows the list as a session is made", () =>
    Effect.gen(function* () {
      const [a, b, c] = [created(1, 1), created(1, 2), created(2, 3)] as const;
      const daemon = yield* Effect.provideService(
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.set.workspaces([demo]);
          yield* daemon.set.members(demo.id, [a, b]);
          yield* daemon.set.titles([titled(a), titled(b)]);
          return daemon;
        }),
        Plugins,
        loadedWith(byDay("acme/days-ui")),
      );
      const element = yield* show(daemon.layer);
      yield* settled(() => titlesOf(element).length === 1);
      expect(titlesOf(element)).toStrictEqual([["2025-01-01", "Title 1", "Title 2"]]);
      yield* daemon.set.titles([titled(a), titled(b), titled(c)]);
      yield* daemon.set.members(demo.id, [a, b, c]);
      yield* settled(() => titlesOf(element).length === 2);
      expect(titlesOf(element)).toStrictEqual([
        ["2025-01-02", "Title 3"],
        ["2025-01-01", "Title 1", "Title 2"],
      ]);
    }).pipe(Effect.scoped),
  );
});

const Stacked = Html.component({
  name: "Stacked",
  props: SessionRow.props,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: Schema.Literal("copied"),
}).make({
  init: () => ({ copied: false }),
  update: ($) => $.set({ copied: true }),
  view: (h, { copied }) =>
    h.div.children(
      h.span.attr("data-line", "first").children(h.props.session.title),
      h.small.attr("data-line", "second").children(`made ${h.props.session.created}`),
      h.button
        .attr("data-extra", "copy")
        .on("click", "copied")
        .children(copied ? "Copied" : "Copy"),
    ),
});

const Crashing = Html.component({
  name: "Crashing",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: () => {
    throw new Error("the row crashed");
  },
});

const CrashesWhenFailed = Html.component({
  name: "CrashesWhenFailed",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    if (h.props.session.mark === "failed") throw new Error("the row crashed at a later update");
    return h.span.attr("data-line", "first").children(h.props.session.title);
  },
});

const conversation = (session: string, where: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
  where,
});

describe("the buttons of pico other than a session's", () => {
  it.effect(
    "opens a draft and the New session button beside at Enter with the key that a click takes for it",
    () =>
      Effect.gen(function* () {
        const { element, drafts, opened } = yield* Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.set.workspaces([demo]);
          yield* daemon.set.members(demo.id, [s0]);
          yield* daemon.set.titles([titled(s0)]);
          const element = yield* show(daemon.layer);
          yield* settled(() => treeOf(element).length === 1);
          return { element, drafts: daemon.drafts, opened: daemon.opened };
        });
        yield* drafts.begin(s3, demo.id);
        yield* drafts.update(s3, (draft) => ({ ...draft, text: "later" }));
        yield* settled(() => element.querySelectorAll("nav li").length === 2);
        const draft = "nav li:first-child > div > button";
        expect(send(element, draft, "keydown", { key: "Enter" })).toBe("left to the browser");
        expect(send(element, draft, "keydown", { key: "Enter", ctrlKey: true })).toBe("taken");
        yield* settled(() => opened.length > 0);
        expect(opened).toStrictEqual([conversation(s3, "beside")]);
        expect(send(element, "nav > button", "keydown", { key: "c", ctrlKey: true })).toBe(
          "left to the browser",
        );
        expect(send(element, "nav > button", "keydown", { key: "Enter", ctrlKey: true })).toBe(
          "taken",
        );
      }).pipe(Effect.scoped),
  );
});

describe("the session row of pico", () => {
  it.effect("draws pico's own content in the row of each session while no plugin replaces it", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1]);
      yield* daemon.set.titles([titled(s0), titled(s1)]);
      yield* daemon.set.unread([{ session: s1, mark: "needs you", readThrough: 0 }]);
      const element = yield* show(daemon.layer);
      yield* settled(() =>
        [...element.querySelectorAll("[data-own]")].some((own) =>
          own.textContent?.includes("Needs"),
        ),
      );
      expect(
        [...element.querySelectorAll("[data-own]")].map((own) => own.textContent),
      ).toStrictEqual(["Title 0", "Title 1Needs you"]);
    }).pipe(Effect.scoped),
  );
});

describe("a replaced session row", () => {
  const shown = (view: typeof Stacked | typeof Crashing | typeof CrashesWhenFailed) =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1]);
      yield* daemon.set.titles([titled(s0), titled(s1)]);
      yield* daemon.set.unread([{ session: s1, mark: "unread", readThrough: 0 }]);
      const element = yield* show(Layer.merge(daemon.layer, SessionRow.toLayer(view)));
      yield* settled(() => marksOf(element).some(({ mark }) => mark === "unread"));
      return { daemon, element };
    });

  it.effect(
    "draws its own two lines and a button beside the one control that opens the session, which a click or Enter on the button does not press",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* shown(Stacked);
        const row = `${rowOf(1)}`;
        const opener = element.querySelector(`${row} > button[title]`);
        expect(opener?.textContent).toBe("Title 1 Unread");
        expect(opener?.querySelector("button")).toBeNull();
        expect(
          [...element.querySelectorAll(`${row} [data-line]`)].map((line) => line.tagName),
        ).toStrictEqual(["SPAN", "SMALL"]);
        expect(element.querySelectorAll("nav li button[title]")).toHaveLength(2);

        click(element, `${row} [data-extra]`);
        yield* settled(
          () => element.querySelector(`${row} [data-extra]`)?.textContent === "Copied",
        );
        expect(
          send(element, `${row} [data-extra]`, "keydown", { key: "Enter", ctrlKey: true }),
        ).toBe("left to the browser");
        yield* settled(() => daemon.opened.length > 0, 20);
        expect(daemon.opened).toStrictEqual([]);

        click(element, `${row} > button[title]`);
        yield* settled(() => daemon.opened.length > 0);
        expect(daemon.opened).toStrictEqual([conversation(s1, "reuse")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "opens a menu from a right click on the plugin's button as it does from the rest of the row",
    () =>
      Effect.gen(function* () {
        const { element } = yield* shown(Stacked);
        const target = element.querySelector(`${rowOf(1)} [data-extra]`);
        const event = new (globalThis as unknown as { MouseEvent: typeof MouseEvent }).MouseEvent(
          "contextmenu",
          {
            bubbles: true,
            cancelable: true,
            clientX: 20,
            clientY: 20,
            button: 2,
          },
        );
        (target as unknown as EventTarget).dispatchEvent(event);
        expect(event.defaultPrevented).toBe(true);
        yield* settled(() => element.querySelectorAll('[role="menuitem"]').length > 0);
        expect(
          [...element.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent),
        ).toStrictEqual(["Open to the side", "Copy ID", "Archive"]);
      }).pipe(Effect.scoped),
  );

  it.effect("opens beside at Command+Enter on the row's button and on none of the plugin's", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* shown(Stacked);
      expect(
        send(element, `${rowOf(1)} > button[title]`, "keydown", { key: "Enter", ctrlKey: true }),
      ).toBe("taken");
      yield* settled(() => daemon.opened.length > 0);
      expect(daemon.opened).toStrictEqual([conversation(s1, "beside")]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "falls back to pico's own row of the one session whose later update throws, and the others keep the plugin's view",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* shown(CrashesWhenFailed);
        expect(element.querySelectorAll("[data-own]")).toHaveLength(0);
        yield* daemon.set.unread([{ session: s1, mark: "failed", readThrough: 0 }]);
        yield* settled(() => element.querySelectorAll("[data-own]").length > 0);
        expect(
          [...element.querySelectorAll("[data-own]")].map((own) => own.textContent),
        ).toStrictEqual(["Title 1"]);
        expect(
          [...element.querySelectorAll("[data-line]")].map((line) => line.textContent),
        ).toStrictEqual(["Title 0"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "falls back to pico's own row where the view throws, and the other parts of the tree stand",
    () =>
      Effect.gen(function* () {
        const { element } = yield* shown(Crashing);
        expect(treeOf(element)).toStrictEqual([["demo", "Title 0", "Title 1 Unread"]]);
        expect(element.querySelectorAll("[data-own]")).toHaveLength(2);
      }).pipe(Effect.scoped),
  );
});
