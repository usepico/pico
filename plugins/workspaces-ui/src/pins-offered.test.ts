// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { SessionId } from "@usepico/transcript/api";
import { dom, names, pointer, reached, sessions, spoken } from "../test/folding.ts";
import { grouped, idOf, marked, ranked, site, siteOf } from "../test/grouping.ts";
import { rightClick, settled, titled } from "../test/tree.ts";
import { rowOf } from "../test/menus.ts";
import { buttonsOf, groupsOf, pinFrom } from "../test/pins.ts";

const spokenOf = (element: Parameters<typeof groupsOf>[0], n: number) =>
  element.querySelector(`button[data-session="${idOf(n)}"]`)?.getAttribute("aria-description");

const entries = (element: Parameters<typeof groupsOf>[0]) =>
  [...element.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

describe("what a row offers while the pointer is on the list", () => {
  it.effect("stays Archive for a session another device pins, until the pointer leaves", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      yield* daemon.set.pins([idOf(3)]);
      yield* settled(() => false, 20);
      expect(buttonsOf(element, "Archive")).toContain("Archive Title 3");
      expect(buttonsOf(element, "Unpin")).toStrictEqual([]);
      expect(spokenOf(element, 3) ?? "").not.toContain("Pinned");
      rightClick(element, rowOf(3));
      yield* reached(() => entries(element).length === 4);
      expect(entries(element)[0]).toBe("Pin");
      pointer(element, "pointerleave");
      yield* reached(() => buttonsOf(element, "Unpin").includes("Unpin Title 3"));
      expect(spokenOf(element, 3)).toContain("Pinned");
    }).pipe(Effect.scoped),
  );

  it.effect("stays Unpin for a session another device unpins, until the pointer leaves", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      pointer(element, "pointerenter");
      yield* daemon.set.pins([]);
      yield* settled(() => false, 20);
      expect(buttonsOf(element, "Unpin")).toStrictEqual(["Unpin Title 3"]);
      expect(spokenOf(element, 3)).toContain("Pinned");
      rightClick(element, rowOf(3));
      yield* reached(() => entries(element).length === 4);
      expect(entries(element)[0]).toBe("Unpin");
      pointer(element, "pointerleave");
      yield* reached(() => buttonsOf(element, "Unpin").length === 0);
      expect(buttonsOf(element, "Archive")).toContain("Archive Title 3");
    }).pipe(Effect.scoped),
  );

  it.effect("follows the user's own pin at once, and the value for a session new to pico", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      pointer(element, "pointerenter");
      yield* pinFrom(element, 3, "Pin");
      yield* reached(() => buttonsOf(element, "Unpin").includes("Unpin Title 3"));
      expect(groupsOf(element)[0]?.rows).toStrictEqual(names(3));
      const added = SessionId.make("01KDVDNA006WS0A7AS7VS1T4TJ");
      yield* daemon.set.members(site.id, [...siteOf(18), added]);
      yield* daemon.set.titles([...sessions(18), added].map(titled));
      yield* daemon.set.states([
        ...ranked(18),
        { session: added, running: false, needsUser: false, lastMessage: 0, archived: false },
      ]);
      yield* daemon.set.pins([idOf(3), added]);
      yield* reached(() => buttonsOf(element, "Unpin").includes("Unpin Title J"));
      expect(buttonsOf(element, "Unpin")).toContain("Unpin Title 3");
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the entry of a menu that is open when another device pins", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped(null);
      rightClick(element, rowOf(3));
      yield* reached(() => entries(element).length === 4);
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => groupsOf(element)[0]?.heading === "Pinned");
      expect(entries(element)[0]).toBe("Pin");
    }).pipe(Effect.scoped),
  );
});

describe("the focus on the Unpin button of a failed session in Needs you", () => {
  it.effect("goes to the row's own button when Unpin turns into Archive", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* grouped("needs-you");
      yield* daemon.set.unread([marked(3, "failed")]);
      yield* daemon.set.pins([idOf(3)]);
      yield* reached(() => buttonsOf(element, "Unpin").includes("Unpin Title 3"));
      expect(groupsOf(element)[0]?.heading).toBe("Needs you");
      const button = element.querySelector('button[aria-label="Unpin Title 3"]');
      (button as unknown as HTMLElement).focus();
      (button as unknown as HTMLElement).click();
      yield* reached(() => buttonsOf(element, "Archive").includes("Archive Title 3"));
      yield* reached(() => dom.document.activeElement?.hasAttribute("data-session") === true);
      expect(dom.document.activeElement?.getAttribute("data-session")).toBe(idOf(3));
      expect(dom.document.activeElement?.getAttribute("aria-label")).toBeNull();
      expect(spoken(dom.document.activeElement as never)).toContain("Title 3");
    }).pipe(Effect.scoped),
  );
});
