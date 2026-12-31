import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import type { Element as DomElement } from "happy-dom";
import type { SessionRow } from "../src/api.ts";
import { click, daemonDouble, Plugins, settled, show, titled } from "./tree.ts";
import { dom, ended, idOf, marked, ranked, sessions, site } from "./folding.ts";
import { loadedWith, plugin } from "./groups.ts";
import { demo } from "./menus.ts";

export const siteOf = (count: number) => Array.from({ length: count - 10 }, (_, n) => idOf(10 + n));

export const key = "pico/workspaces-ui/grouping";

// 18 sessions in two workspaces: 0 to 9 in demo, 10 to 17 in site. Session n has the n-th newest message.
export const grouped = (
  stored: string | null,
  {
    count = 18,
    plugins = [],
    row,
    unreadHeld = false,
    pinsHeld = false,
    away = false,
  }: {
    unreadHeld?: boolean;
    pinsHeld?: boolean;
    away?: boolean;
    count?: number;
    plugins?: ReadonlyArray<ReturnType<typeof plugin>>;
    row?: Layer.Layer<SessionRow>;
  } = {},
) =>
  Effect.provideService(
    Effect.gen(function* () {
      dom.localStorage.clear();
      if (stored !== null) dom.localStorage.setItem(key, stored);
      yield* TestClock.setTime(Date.UTC(2026, 0, 15, 12, 0, 0));
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo, site]);
      yield* daemon.set.members(demo.id, sessions(10));
      yield* daemon.set.members(site.id, siteOf(count));
      yield* daemon.set.titles(sessions(count).map(titled));
      yield* daemon.set.states(ranked(count));
      if (unreadHeld) yield* daemon.set.holdUnread(true);
      if (pinsHeld) yield* daemon.set.holdPins(true);
      if (away) yield* daemon.set.quiet(true);
      const element = yield* show(
        row === undefined ? daemon.layer : Layer.merge(daemon.layer, row),
      );
      if (!unreadHeld && !pinsHeld)
        yield* settled(() => element.querySelectorAll("section li").length > 0);
      return { daemon, element };
    }),
    Plugins,
    loadedWith(...plugins),
  );

export const groupingButton = 'header [aria-haspopup="menu"]';

export const choose = (element: DomElement, label: string) =>
  Effect.gen(function* () {
    click(element, groupingButton);
    yield* settled(() => element.querySelector("header [role=menu][data-open]") !== null);
    const item = [...element.querySelectorAll("header [role=menuitemradio]")].find(
      (each) => each.textContent === label,
    );
    if (item === undefined) throw new Error(`no choice ${label}`);
    (item as unknown as { click: () => void }).click();
  });

export { ended, idOf, marked, ranked, site };
