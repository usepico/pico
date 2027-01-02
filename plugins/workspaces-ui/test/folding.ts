import * as Effect from "effect/Effect";
import * as TestClock from "effect/testing/TestClock";
import { SessionId } from "@usepico/transcript/api";
import { daemonDouble, Plugins, send, show, settled, titled, workspace } from "./tree.ts";
import { loadedWith, plugin } from "./groups.ts";
import { demo } from "./menus.ts";
import type { Element as DomElement, Window } from "happy-dom";

export const dom = globalThis as unknown as Window;
export const minute = 60_000;
const NOW = Date.UTC(2026, 0, 15, 12, 0, 0);
export const idOf = (n: number) =>
  SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${"0123456789ABCDEFGH"[n]}`);
export const ended = (n: number, ago: number, archived = false) => ({
  session: idOf(n),
  running: false,
  needsUser: false,
  lastMessage: NOW - ago,
  archived,
});
export const marked = (
  n: number,
  mark: "unread" | "needs you" | "failed" | "running" | "paused",
) => ({
  session: idOf(n),
  mark,
  readThrough: 0,
});

// Session n has the n-th newest message.
export const ranked = (count: number) =>
  Array.from({ length: count }, (_, n) => ended(n, (n + 1) * minute));

export const site = workspace(2, "site");
export const titlesOf = (element: DomElement) =>
  [...element.querySelectorAll("li [data-own]")].map((own) => own.textContent?.slice(0, 7));
export const names = (...ns: ReadonlyArray<number>) =>
  ns.map((n) => `Title ${"0123456789ABCDEFGH"[n]}`);
// What a screen reader gets from a heading: the visible marks and numbers are hidden from it.
export const spoken = (button: DomElement | null) => {
  const copy = button?.cloneNode(true) as DomElement | undefined;
  copy?.querySelectorAll("[aria-hidden]").forEach((each) => each.remove());
  return copy?.textContent;
};
export const moreOf = (element: DomElement) =>
  element.querySelector("[data-more]")?.textContent ?? null;
export const heading = (element: DomElement) => element.querySelector("h2 button");
const list = (element: DomElement) => {
  const found = element.querySelector("nav > div > section")?.parentElement;
  if (found === null || found === undefined) throw new Error("no list");
  return found;
};
export const pointer = (element: DomElement, type: "pointerenter" | "pointerleave") =>
  list(element).dispatchEvent(new dom.Event(type));

export const sessions = (count: number) => Array.from({ length: count }, (_, n) => idOf(n));

export const many = (count: number, ...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.provideService(
    Effect.gen(function* () {
      dom.localStorage.clear();
      yield* TestClockAt;
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, sessions(count));
      yield* daemon.set.titles(sessions(count).map(titled));
      yield* daemon.set.states(ranked(count));
      const element = yield* show(daemon.layer);
      yield* settled(() => titlesOf(element).length > 0);
      return { daemon, element };
    }),
    Plugins,
    loadedWith(...plugins),
  );

const TestClockAt = TestClock.setTime(NOW);

export const tabOf = (n: number) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session: idOf(n) },
});

export const twoGroups = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  Effect.provideService(
    Effect.gen(function* () {
      dom.localStorage.clear();
      yield* TestClockAt;
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo, site]);
      yield* daemon.set.members(demo.id, sessions(10));
      yield* daemon.set.members(site.id, [10, 11, 12, 13, 14, 15, 16, 17].map(idOf));
      yield* daemon.set.titles(sessions(18).map(titled));
      yield* daemon.set.states(ranked(18));
      const element = yield* show(daemon.layer);
      yield* settled(() => titlesOf(element).length === 10);
      return { daemon, element };
    }),
    Plugins,
    loadedWith(...plugins),
  );

export const focusIn = (element: DomElement, selector: string, type: "focusin" | "focusout") => {
  const target = element.querySelector(selector);
  if (target === null) throw new Error(`nothing matches ${selector}`);
  target.dispatchEvent(new dom.FocusEvent(type, { bubbles: true }));
};

export const menuLabelsOf = (element: DomElement) =>
  [...element.querySelectorAll('[role="menuitem"]')].map((item) => item.textContent);

export const keyDown = (element: DomElement, selector: string, key: string) =>
  send(element, selector, "keydown", { key });

class Unseen {
  readonly told: IntersectionObserverCallback;
  constructor(told: IntersectionObserverCallback) {
    this.told = told;
  }
  observe(target: Element) {
    queueMicrotask(() =>
      this.told([{ target, intersectionRatio: 0 } as IntersectionObserverEntry], this as never),
    );
  }
  unobserve() {}
  disconnect() {}
}

export const outOfView = (reduced: boolean) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const saved = { observer: globalThis.IntersectionObserver, media: globalThis.matchMedia };
      const scroll: Array<unknown> = [];
      Object.assign(globalThis, {
        IntersectionObserver: Unseen,
        matchMedia: () => ({ matches: reduced }),
      });
      dom.Element.prototype.scrollIntoView = (options?: unknown) => {
        scroll.push(options);
      };
      return { saved, scroll };
    }),
    ({ saved }) => Effect.sync(() => Object.assign(globalThis, saved)),
  ).pipe(Effect.map(({ scroll }) => scroll));

export const pillOf = (element: DomElement) => element.querySelector("button[data-pill]");

// Waits for a state like `settled`, and fails when it never comes, so that a wait that ran out is not taken for a pass.
export const reached = (check: () => boolean, times = 1_000) =>
  Effect.andThen(
    settled(check, times),
    Effect.sync(() => {
      if (!check()) throw new Error(`never reached: ${check.toString()}`);
    }),
  );

export const sectionsOf = (element: DomElement) =>
  [...element.querySelectorAll("section")].map((section) => ({
    heading: section.querySelector("h2")?.textContent,
    rows: titlesOf(section),
  }));
