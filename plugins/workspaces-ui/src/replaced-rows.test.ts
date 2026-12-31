// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { SessionRow } from "./api.ts";
import { extend, loadedWith, plugin } from "../test/groups.ts";
import {
  click,
  daemonDouble,
  marksOf,
  Plugins,
  send,
  sessionId,
  settled,
  show,
  titled,
  treeOf,
} from "../test/tree.ts";
import { demo, rowOf, s0, s1 } from "../test/menus.ts";

const s3 = sessionId(3);

const Stacked = Html.component({
  name: "Stacked",
  props: SessionRow.props,
  model: Schema.Struct({ copied: Schema.Boolean }),
  message: Schema.Literal("copied"),
}).make({
  init: () => ({ copied: false }),
  update: ($) => $.set({ copied: true }),
  view: (h, { copied }) =>
    h.div.attr("data-session", h.props.session.id).children(
      h.span.attr("data-line", "first").children(h.props.session.title),
      h.small.attr("data-line", "second").children(`made ${h.props.session.created}`),
      h.button
        .attr("data-extra", "copy")
        .attr("data-session", h.props.session.id)
        .on("click", "copied")
        .children(copied ? "Copied" : "Copy"),
    ),
});

const Nested = Html.component({
  name: "Nested",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.ul.children(
      h.li.children(
        h.button.attr("data-extra", "nested").children(`more of ${h.props.session.title}`),
      ),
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
        expect(send(element, "nav > header > button", "keydown", { key: "c", ctrlKey: true })).toBe(
          "left to the browser",
        );
        expect(
          send(element, "nav > header > button", "keydown", { key: "Enter", ctrlKey: true }),
        ).toBe("taken");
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
        [...element.querySelectorAll("[data-own]")].some((own) => own.textContent?.includes("?")),
      );
      expect(
        [...element.querySelectorAll("[data-own]")].map((own) => own.textContent),
      ).toStrictEqual(["Title 0now", "Title 1?"]);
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
        const opener = element.querySelector(`${row} > button`);
        expect(opener?.textContent).toBe("Title 1 Unread");
        expect(opener?.hasAttribute("aria-description")).toBe(false);
        expect(opener?.querySelector("button")).toBeNull();
        expect(
          [...element.querySelectorAll(`${row} [data-line]`)].map((line) => line.tagName),
        ).toStrictEqual(["SPAN", "SMALL"]);
        expect(element.querySelectorAll("nav li div[title]")).toHaveLength(2);

        click(element, `${row} [data-extra]`);
        yield* settled(
          () => element.querySelector(`${row} [data-extra]`)?.textContent === "Copied",
        );
        expect(
          send(element, `${row} [data-extra]`, "keydown", { key: "Enter", ctrlKey: true }),
        ).toBe("left to the browser");
        yield* settled(() => daemon.opened.length > 0, 20);
        expect(daemon.opened).toStrictEqual([]);

        click(element, `${row} > button`);
        yield* settled(() => daemon.opened.length > 0);
        expect(daemon.opened).toStrictEqual([conversation(s1, "reuse")]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the state and the elements of a plugin's row when the order of the rows changes",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* shown(Stacked);
        const idle = (session: typeof s0, lastMessage: number) => ({
          session,
          running: false,
          needsUser: false,
          lastMessage,
        });
        const firstRow = () => element.querySelector("nav li > div")?.id.split("-").at(-1);
        yield* daemon.set.states([idle(s0, 1), idle(s1, 2)]);
        yield* settled(() => firstRow() === s1);
        const copy = element.querySelector(`${rowOf(0)} [data-extra]`);
        click(element, `${rowOf(0)} [data-extra]`);
        yield* settled(() => copy?.textContent === "Copied");

        yield* daemon.set.states([idle(s0, 3), idle(s1, 2)]);
        yield* settled(() => firstRow() === s0);
        expect(element.querySelector(`${rowOf(0)} [data-extra]`)).toBe(copy);
        expect(copy?.textContent).toBe("Copied");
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
        ).toStrictEqual(["Pin", "Open to the side", "Copy ID", "Archive"]);
      }).pipe(Effect.scoped),
  );

  it.effect("opens beside at Command+Enter on the row's button and on none of the plugin's", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* shown(Stacked);
      expect(
        send(element, `${rowOf(1)} > button`, "keydown", { key: "Enter", ctrlKey: true }),
      ).toBe("taken");
      yield* settled(() => daemon.opened.length > 0);
      expect(daemon.opened).toStrictEqual([conversation(s1, "beside")]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "opens nothing at Command+Enter on a plugin's button or content that carries data-session",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* shown(Stacked);
        const row = rowOf(1);
        for (const target of [`${row} [data-extra]`, `${row} [data-line="first"]`])
          expect(send(element, target, "keydown", { key: "Enter", ctrlKey: true })).toBe(
            "left to the browser",
          );
        yield* settled(() => daemon.opened.length > 0, 20);
        expect(daemon.opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "does not run a plugin's button with the click that a browser sends when the finger of a long press lifts",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* shown(Stacked);
        const button = element.querySelector(`${rowOf(1)} [data-extra]`) as unknown as HTMLElement;
        const { Touch, TouchEvent } = globalThis;
        const touch = new Touch({ identifier: 1, target: button, clientX: 20, clientY: 20 });
        button.dispatchEvent(
          new TouchEvent("touchstart", {
            bubbles: true,
            touches: [touch],
            changedTouches: [touch],
          }),
        );
        yield* settled(() => element.querySelector('[role="menuitem"]') !== null);
        expect(element.querySelector('[role="menuitem"]')).not.toBeNull();
        button.dispatchEvent(
          new TouchEvent("touchend", { bubbles: true, touches: [], changedTouches: [touch] }),
        );
        const link = document.createElement("a");
        link.href = "#plugin-link";
        button.parentElement?.append(link);
        const linkClick = new (
          globalThis as unknown as { MouseEvent: typeof MouseEvent }
        ).MouseEvent("click", { bubbles: true, cancelable: true });
        link.dispatchEvent(linkClick);
        expect(linkClick.defaultPrevented).toBe(true);
        button.click();
        yield* settled(() => button.textContent === "Copied", 40);
        expect(button.textContent).toBe("Copy");
        expect(daemon.opened).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  describe("when a mark moves a session to another group", () => {
    const byMark = plugin(
      "acme/status-ui",
      extend((all) => {
        const sessions = all.flatMap((each) => each.sessions);
        return [
          {
            id: "acme/status-ui/unread",
            title: "Unread",
            sessions: sessions.filter((s) => s.mark === "unread"),
          },
          {
            id: "acme/status-ui/other",
            title: "Other",
            sessions: sessions.filter((s) => s.mark !== "unread"),
          },
        ];
      }),
    );
    const moved = (
      focus: (element: Parameters<typeof treeOf>[0]) => void,
      view: typeof Stacked = Stacked,
    ) =>
      Effect.gen(function* () {
        const daemon = yield* Effect.provideService(
          Effect.gen(function* () {
            const daemon = yield* daemonDouble;
            yield* daemon.set.workspaces([demo]);
            yield* daemon.set.members(demo.id, [s0, s1]);
            yield* daemon.set.titles([titled(s0), titled(s1)]);
            return daemon;
          }),
          Plugins,
          loadedWith(byMark),
        );
        const element = yield* show(Layer.merge(daemon.layer, SessionRow.toLayer(view)));
        yield* settled(() => element.querySelectorAll("nav li").length === 2);
        focus(element);
        yield* daemon.set.unread([{ session: s1, mark: "unread", readThrough: 0 }]);
        yield* settled(() => element.querySelector('section[aria-label="Unread"] li') !== null);
        return element;
      });
    const own = (element: Parameters<typeof treeOf>[0], section: string) =>
      element.querySelector(`section[aria-label="${section}"] li > div > button`);

    it.effect("gives the focus of the row's button to the button in its new place", () =>
      Effect.gen(function* () {
        const element = yield* moved((el) =>
          (el.querySelector(`${rowOf(1)} > button`) as unknown as HTMLElement).focus(),
        );
        expect(document.activeElement).toBe(own(element, "Unread"));
      }).pipe(Effect.scoped),
    );

    it.effect("gives the focus of the plugin's button in the row to the row's own button", () =>
      Effect.gen(function* () {
        const element = yield* moved((el) =>
          (el.querySelector(`${rowOf(1)} [data-extra]`) as unknown as HTMLElement).focus(),
        );
        expect(document.activeElement).toBe(own(element, "Unread"));
      }).pipe(Effect.scoped),
    );

    it.effect("gives the focus of a button in a list of the plugin's own to the row's button", () =>
      Effect.gen(function* () {
        const element = yield* moved(
          (el) => (el.querySelector(`${rowOf(1)} [data-extra]`) as unknown as HTMLElement).focus(),
          Nested as unknown as typeof Stacked,
        );
        expect(document.activeElement).toBe(own(element, "Unread"));
      }).pipe(Effect.scoped),
    );

    it.effect(
      "takes no focus from an element outside the list when the list did not hear it leave",
      () =>
        Effect.gen(function* () {
          const outside = document.createElement("input");
          document.body.append(outside);
          const deaf = (event: Event) => event.stopPropagation();
          document.addEventListener("focusout", deaf, { capture: true });
          yield* Effect.addFinalizer(() =>
            Effect.sync(() => {
              outside.remove();
              document.removeEventListener("focusout", deaf, { capture: true });
            }),
          );
          yield* moved((el) => {
            (el.querySelector(`${rowOf(1)} > button`) as unknown as HTMLElement).focus();
            outside.focus();
          });
          expect(document.activeElement).toBe(outside);
        }).pipe(Effect.scoped),
    );

    it.effect("gives no focus to a row after the focus was let go of on purpose", () =>
      Effect.gen(function* () {
        const element = yield* moved((el) => {
          const button = el.querySelector(`${rowOf(1)} > button`) as unknown as HTMLElement;
          button.focus();
          button.blur();
        });
        expect(document.activeElement).not.toBe(own(element, "Unread"));
      }).pipe(Effect.scoped),
    );
  });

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

describe("a draft that a handler moves to a group of its own", () => {
  const mine = plugin(
    "acme/mine-ui",
    extend((all) => {
      const sessions = all.flatMap((each) => each.sessions);
      return [
        {
          id: "acme/mine-ui/drafts",
          title: "Mine",
          sessions: sessions.filter((each) => each.draft),
        },
        {
          id: "acme/mine-ui/rest",
          title: "Rest",
          sessions: sessions.filter((each) => !each.draft),
        },
      ];
    }),
  );
  const whenMarked = plugin(
    "acme/mine-ui",
    extend((all) => {
      const sessions = all.flatMap((each) => each.sessions);
      if (!sessions.some((each) => each.mark === "unread")) return all;
      return [
        { id: "acme/mine-ui/drafts", title: "Mine", sessions: sessions.filter((e) => e.draft) },
        { id: "acme/mine-ui/rest", title: "Rest", sessions: sessions.filter((e) => !e.draft) },
      ];
    }),
  );
  const start = (handler = mine) =>
    Effect.gen(function* () {
      const daemon = yield* Effect.provideService(
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.set.workspaces([demo]);
          yield* daemon.set.members(demo.id, [s0, s1]);
          yield* daemon.set.titles([titled(s0), titled(s1)]);
          return daemon;
        }),
        Plugins,
        loadedWith(handler),
      );
      const element = yield* show(daemon.layer);
      yield* settled(() => element.querySelectorAll("nav li").length === 2);
      return { daemon, element };
    });
  const draftsIn = (element: Parameters<typeof treeOf>[0], section: string) =>
    [...element.querySelectorAll(`section[aria-label="${section}"] li`)].filter((li) =>
      li.textContent?.includes("Draft"),
    );

  it.effect("is never drawn in the group it was made in, new or restored", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* start();
      const seen: Array<string> = [];
      const observer = new MutationObserver(() => {
        for (const section of element.querySelectorAll("section")) {
          if (draftsIn(element, section.getAttribute("aria-label") ?? "").length > 0)
            seen.push(section.getAttribute("aria-label") ?? "");
        }
      });
      observer.observe(element as unknown as Node, {
        childList: true,
        subtree: true,
        characterData: true,
      });
      yield* Effect.addFinalizer(() => Effect.sync(() => observer.disconnect()));
      yield* daemon.drafts.begin(s3, demo.id);
      yield* daemon.drafts.update(s3, (draft) => ({ ...draft, text: "later" }));
      yield* settled(() => draftsIn(element, "Mine").length === 1);
      yield* daemon.drafts.discard(s3);
      yield* settled(() => draftsIn(element, "Mine").length === 0);
      yield* daemon.drafts.begin(s3, demo.id);
      yield* daemon.drafts.update(s3, (draft) => ({ ...draft, text: "later" }));
      yield* settled(() => draftsIn(element, "Mine").length === 1);
      expect(new Set(seen)).toStrictEqual(new Set(["Mine"]));
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the focus of its button when it moves as the group of the plugin changes", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* start(whenMarked);
      yield* daemon.drafts.begin(s3, demo.id);
      yield* daemon.drafts.update(s3, (draft) => ({ ...draft, text: "later" }));
      yield* settled(() => draftsIn(element, "demo").length === 1);
      const button = (section: string) =>
        element.querySelector(
          `section[aria-label="${section}"] li > div[title*="${s3}"] > button`,
        ) as unknown as HTMLElement;
      button("demo").focus();
      // A mark on a session makes the handler move the draft to its own group.
      yield* daemon.set.unread([{ session: s1, mark: "unread", readThrough: 0 }]);
      yield* settled(() => draftsIn(element, "Mine").length === 1);
      expect(document.activeElement).toBe(button("Mine"));
    }).pipe(Effect.scoped),
  );
});
