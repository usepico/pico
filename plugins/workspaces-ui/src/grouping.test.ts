// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { reached, sectionsOf, spoken, titlesOf, names, dom } from "../test/folding.ts";
import { SessionId } from "@usepico/transcript/api";
import { click, settled } from "../test/tree.ts";
import { demo, site as other, typed } from "../test/drafts.ts";
import { extend, plugin } from "../test/groups.ts";
import * as Html from "effect/ui/html/Html";
import * as Schema from "effect/Schema";
import { SessionRow } from "./api.ts";
import type { Group } from "./api.ts";
import { choose, ended, grouped, groupingButton, key, marked, ranked } from "../test/grouping.ts";

const headings = (element: Parameters<typeof sectionsOf>[0]) =>
  [...element.querySelectorAll("section")].map((section) =>
    spoken(section.querySelector("h2 button")),
  );

// Sessions 1 and 12 need the user, 4 is unread and 13 runs.
const asking = [marked(1, "needs you"), marked(12, "failed")];
const busy = [...asking, marked(4, "unread"), marked(13, "running")];

describe("Needs you first", () => {
  it.effect("holds the sessions that need the user, then the others newest first in Recent", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.states([ended(12, 0), ...ranked(18).filter((_, n) => n !== 12)]);
      yield* daemon.set.unread(busy);
      yield* reached(() => headings(element).length === 2);
      expect(headings(element)).toStrictEqual(["Needs you, 2 sessions", "Recent, 16 sessions"]);
      expect(
        [...element.querySelectorAll("h2 button")].map((b) => b.textContent?.[0]),
      ).toStrictEqual(["?", "R"]);
      const [needs, recent] = sectionsOf(element);
      expect(needs?.rows).toStrictEqual(names(12, 1));
      expect(recent?.rows).toStrictEqual(names(0, 2, 3, 4, 5, 6, 7, 8, 9, 13));
      expect(element.querySelector("[data-more]")?.textContent).toBe("Show 6 more");
    }).pipe(Effect.scoped),
  );

  it.effect("leaves out a group with no session", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped("needs-you");
      expect(headings(element)).toStrictEqual(["Recent, 18 sessions"]);
      expect(titlesOf(element)).toHaveLength(9);
    }).pipe(Effect.scoped),
  );

  it.effect("names the workspace of a row in place of its time, and in its tooltip", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread([marked(0, "unread")]);
      yield* reached(() => element.querySelector('[data-mark="unread"]') !== null);
      const slots = [...element.querySelectorAll("li [data-own] > span:last-child")].map(
        (slot) => slot.firstElementChild?.textContent,
      );
      expect(slots.slice(0, 2)).toStrictEqual(["demo", "demo"]);
      const row = element.querySelector('li [title$="01KDVDNA006WS0A7AS7VS1T4T1"]');
      const lines = row?.getAttribute("title")?.split("\n");
      expect(lines).toHaveLength(4);
      expect([lines?.[0], lines?.[1], lines?.[3]]).toStrictEqual([
        "Title 1",
        "demo",
        "01KDVDNA006WS0A7AS7VS1T4T1",
      ]);
      expect(row?.querySelector("button")?.getAttribute("aria-description")).toContain(
        "Workspace demo",
      );
    }).pipe(Effect.scoped),
  );

  it.effect("keeps each choice's collapsed groups apart and is kept on the device", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped("needs-you");
      (element.querySelector("h2 button") as unknown as { click: () => void }).click();
      yield* reached(() => titlesOf(element).length === 0);
      yield* choose(element, "Group by workspace");
      yield* reached(() => headings(element)[0] === "demo");
      expect(titlesOf(element)).toHaveLength(10);
      expect(dom.localStorage.getItem(key)).toBe("workspace");
      yield* choose(element, "Needs you first");
      yield* reached(() => headings(element)[0] === "Recent, 18 sessions");
      expect(titlesOf(element)).toHaveLength(0);
      expect(dom.localStorage.getItem(key)).toBe("needs-you");
    }).pipe(Effect.scoped),
  );

  it.effect("starts from today's list when nothing readable is stored", () =>
    Effect.gen(function* () {
      for (const stored of [null, "nonsense", '"needs-you"']) {
        yield* Effect.gen(function* () {
          const { element } = yield* grouped(stored);
          expect(headings(element)).toStrictEqual(["demo", "site"]);
        }).pipe(Effect.scoped);
      }
    }).pipe(Effect.scoped),
  );

  it.effect("checks the choice in the menu and shows no workspace name in the other one", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped(null);
      click(element, groupingButton);
      yield* settled(() => element.querySelector("header [role=menu][data-open]") !== null);
      const checked = [...element.querySelectorAll("header [role=menuitemradio]")].map(
        (item) => `${item.textContent}:${item.getAttribute("aria-checked")}`,
      );
      expect(checked).toStrictEqual(["Group by workspace:true", "Needs you first:false"]);
      expect(
        element.querySelector('li [title$="01KDVDNA006WS0A7AS7VS1T4T1"]')?.getAttribute("title"),
      ).not.toContain("demo");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the choices drawn until the menu has settled, and none while it is closed", () =>
    Effect.gen(function* () {
      const { element } = yield* grouped(null);
      const drawn = () => element.querySelectorAll("header [role=menuitemradio]").length;
      expect([drawn(), element.querySelectorAll('[role="group"]').length]).toStrictEqual([0, 0]);
      click(element, groupingButton);
      yield* settled(() => drawn() === 2);
      let finish = () => {};
      const leaving = new Promise<void>((done) => (finish = done));
      const popup = element.querySelector("header [role=menu]") as unknown as {
        getAnimations: () => ReadonlyArray<unknown>;
      };
      popup.getAnimations = () => [
        { finished: leaving, effect: { getComputedTiming: () => ({ endTime: 150 }) } },
      ];
      click(element, groupingButton);
      yield* settled(() => element.querySelector("header [role=menu][data-open]") === null);
      yield* settled(() => false, 10);
      expect(drawn()).toBe(2);
      finish();
      yield* settled(() => drawn() === 0);
    }).pipe(Effect.scoped),
  );

  it.effect("puts the drafts first in Recent, newest first, each with its workspace's name", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.drafts.begin(older, demo.id);
      yield* daemon.drafts.begin(newer, other.id);
      yield* daemon.drafts.update(older, typed("write notes"));
      yield* daemon.drafts.update(newer, typed("fix links"));
      yield* reached(
        () =>
          element.textContent?.includes("fix links Draft") === true &&
          element.textContent.includes("write notes Draft"),
      );
      const rows = [...element.querySelectorAll("section li")].map((li) => li.textContent);
      expect(rows.slice(0, 3)).toStrictEqual([
        "fix links Draftsite",
        "write notes Draftdemo",
        expect.stringMatching(/^Title 0/),
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "runs a handler on either choice, which tells them apart by the ids of the groups",
    () =>
      Effect.gen(function* () {
        const seen: Array<ReadonlyArray<string>> = [];
        const { daemon, element } = yield* grouped("needs-you", {
          plugins: [
            plugin(
              "acme/probe-ui",
              extend((all) => {
                seen.push(all.map(({ id }) => id));
                return all.filter(({ id }) => id !== other.id);
              }),
            ),
          ],
        });
        yield* daemon.set.unread(asking);
        yield* reached(() => headings(element).length === 2);
        expect(seen.at(-1)).toStrictEqual([
          "pico/workspaces-ui/needs-you",
          "pico/workspaces-ui/recent",
        ]);
        expect(headings(element)).toStrictEqual(["Needs you, 2 sessions", "Recent, 16 sessions"]);
        yield* choose(element, "Group by workspace");
        yield* reached(() => headings(element)[0] === "demo");
        expect(seen.at(-1)).toStrictEqual([demo.id, other.id]);
        expect(headings(element)).toStrictEqual(["demo"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps one collapsed state for a plugin's group in both choices", () =>
    Effect.gen(function* () {
      const pinned = (all: ReadonlyArray<Group>): ReadonlyArray<Group> => {
        const top = all.flatMap(({ sessions }) => sessions).slice(0, 1);
        return [
          { id: "acme/pins-ui/pinned", title: "Pinned", sessions: top },
          ...all.map((each) => ({
            ...each,
            sessions: each.sessions.filter(({ id }) => id !== top[0]?.id),
          })),
        ];
      };
      const { element } = yield* grouped("needs-you", {
        plugins: [plugin("acme/pins-ui", extend(pinned))],
      });
      yield* reached(() => headings(element)[0] === "Pinned");
      (element.querySelector("h2 button") as unknown as { click: () => void }).click();
      yield* reached(() => titlesOf(element).length === 9);
      yield* choose(element, "Group by workspace");
      yield* reached(() => headings(element).includes("demo"));
      expect(headings(element)[0]).toBe("Pinned");
      expect(element.querySelector("h2 button")?.getAttribute("aria-expanded")).toBe("false");
    }).pipe(Effect.scoped),
  );

  it.effect("tells the row of a plugin whether to say the workspace, in both choices", () =>
    Effect.gen(function* () {
      const row = (element: Parameters<typeof sectionsOf>[0]) =>
        element.querySelector("[data-shows]")?.getAttribute("data-shows");
      const { element } = yield* grouped("needs-you", { row: SessionRow.toLayer(Shows) });
      expect(row(element)).toBe("true");
      yield* choose(element, "Group by workspace");
      yield* reached(() => headings(element)[0] === "demo");
      expect(row(element)).toBe("false");
    }).pipe(Effect.scoped),
  );
});

const Shows = Html.component({
  name: "Shows",
  props: SessionRow.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    h.span.attr("data-shows", String(h.props.showsWorkspace)).children(h.props.session.title),
});

const older = SessionId.make("01KDVDNA006WS0A7AS7VS1T4Z1");
const newer = SessionId.make("01KDVDNA016WS0A7AS7VS1T4Z2");
