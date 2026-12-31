import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Page } from "playwright";
import { vi } from "vitest";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  contentOf,
  drag,
  panel,
  panels,
  promise,
  resizedTo,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import {
  closeTo,
  long,
  look,
  mover,
  nav,
  notes,
  open,
  pair,
  railHome,
  short,
  thief,
  twice,
} from "../test/message-rail.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

const off = '[plugins."@usepico/message-rail-ui"]\nenabled = false\n';

// The left and right edge of a reply's text, and the right edge of the text that reaches furthest, in the page.
const edges = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const reply = document.querySelector('li[data-type="pico/conversation-ui/assistant"] p');
      const all = [...document.querySelectorAll('[aria-label="Conversation"] [data-through] li p')];
      const box = reply?.getBoundingClientRect();
      return {
        left: box?.left ?? Number.NaN,
        right: box?.right ?? Number.NaN,
        furthest: Math.max(...all.map((each) => each.getBoundingClientRect().right)),
      };
    }),
  );

// Sets the window so that the Panel of the open conversation is about `width` wide.
const panelOf = (window: Window, width: number) =>
  Effect.gen(function* () {
    let target = 2 * width + 24;
    for (let tries = 0; tries < 4; tries++) {
      yield* resizedTo(window, target, 900);
      const now = yield* promise(() =>
        window.page.evaluate(
          () =>
            document.querySelector('section[aria-label^="Session "]')?.getBoundingClientRect()
              .width ?? 0,
        ),
      );
      if (Math.abs(now - width) <= 1) return now;
      target += 2 * Math.round(width - now);
    }
    return yield* Effect.die(`no window gives a Panel of ${width} px`);
  });

const placesOf = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document
        .querySelector('[aria-label="Conversation"]')
        ?.getBoundingClientRect();
      const box = (selector: string) => {
        const each = document.querySelector(selector)?.getBoundingClientRect();
        return each === undefined || scroller === undefined
          ? null
          : {
              left: each.left - scroller.left,
              right: scroller.right - each.right,
              top: each.top - scroller.top,
              foot: scroller.bottom - each.bottom,
              width: each.width,
            };
      };
      return {
        height: scroller?.height ?? 0,
        notes: box("[data-notes-strip]"),
        rail: box('nav[aria-label="Your messages"]'),
        sides:
          document.querySelector("[data-sides]") === null
            ? null
            : getComputedStyle(document.querySelector("[data-sides]") as Element).display,
      };
    }),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the message rail of the desktop window", (it) => {
  it.effect(
    "shows no rail for one message or on the page of a new session and leaves the text where it is without the plugin, keeps the text off the ticks in a Panel 800 px wide and in place in one 1200 px wide, and shows no strips in a Panel under 480 px",
    () =>
      Effect.gen(function* () {
        const on = yield* railHome();
        const without = yield* railHome(off);
        for (const [window, session] of [
          [on.window, short],
          [without.window, short],
        ] as const) {
          yield* open(window, session);
        }
        yield* settled(
          promise(() => on.page.locator("li").count()),
          (n) => n > 0,
        );
        for (const width of [800, 1200]) {
          yield* panelOf(on.window, width);
          yield* panelOf(without.window, width);
          yield* settled(
            promise(() => on.page.locator("li").count()),
            (n) => n > 0,
          );
          const one = yield* edges(on.page);
          expect(one).toStrictEqual(yield* edges(without.page));
          expect(yield* promise(() => on.page.locator(nav).count())).toBe(0);
        }
        yield* promise(() => on.page.getByRole("button", { name: "New session" }).first().click());
        yield* settled(
          promise(() => on.page.locator('section[data-page="new"]').count()),
          (n) => n === 1,
        );
        expect(yield* promise(() => on.page.locator(`${nav}, [data-sides]`).count())).toBe(0);

        for (const window of [on.window, without.window]) yield* open(window, long);
        yield* settled(look(on.page), (now) => now.ticks === 35, "60 seconds");
        yield* panelOf(on.window, 800);
        yield* Effect.sleep("500 millis");
        const narrow = yield* edges(on.page);
        const ticks = yield* promise(() =>
          on.page
            .locator(`${nav} > div:first-child`)
            .evaluate((each) => each.getBoundingClientRect().left),
        );
        expect(narrow.furthest).toBeLessThanOrEqual(ticks);
        // The text ends 24 px of gutter plus 28 px from the edge of the area: 12 px nearer than the 16 px of
        // free room beside the 768 px column and the same 24 px of gutter leave it without the plugin.
        yield* panelOf(without.window, 800);
        yield* Effect.sleep("500 millis");
        const plain = yield* edges(without.page);
        closeTo(plain.furthest - narrow.furthest, 12);
        closeTo(plain.right - narrow.right, 12);
        closeTo(plain.left - narrow.left, 0);
        yield* panelOf(on.window, 1200);
        yield* panelOf(without.window, 1200);
        yield* Effect.sleep("500 millis");
        const wide = yield* edges(on.page);
        expect(wide).toStrictEqual(yield* edges(without.page));
        yield* panelOf(on.window, 440);
        expect((yield* placesOf(on.page)).sides).toBe("none");
        expect(yield* promise(() => without.page.locator(nav).count())).toBe(0);
        expect(
          yield* promise(() =>
            without.page.locator('li[data-type="pico/conversation-ui/assistant"]').count(),
          ),
        ).toBe(35);
      }),
  );

  it.effect(
    "catches the pointer over the whole rail and leaves the area above, below and beside it and the scrollbar to the conversation",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* panelOf(window, 800);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* Effect.sleep("500 millis");
        const hit = yield* promise(() =>
          page.evaluate((selector) => {
            const scroller = document.querySelector('[aria-label="Conversation"]');
            const area = scroller?.getBoundingClientRect();
            const rail = document.querySelector(selector)?.getBoundingClientRect();
            if (area === undefined || rail === undefined) return null;
            const x = rail.left + rail.width / 2;
            const at = (y: number) => {
              const found = document.elementFromPoint(x, y);
              return {
                rail: found?.closest(selector) !== null,
                scroller: scroller?.contains(found) === true,
              };
            };
            return {
              above: at(rail.top - 4),
              top: at(rail.top + 2),
              bottom: at(rail.bottom - 2),
              below: at(rail.bottom + 4),
              beside: {
                rail:
                  document.elementFromPoint(rail.left - 4, rail.top + 10)?.closest(selector) !==
                  null,
              },
            };
          }, nav),
        );
        expect(hit).toStrictEqual({
          above: { rail: false, scroller: true },
          top: { rail: true, scroller: false },
          bottom: { rail: true, scroller: false },
          below: { rail: false, scroller: true },
          beside: { rail: false },
        });

        const box = yield* promise(() => page.locator('[aria-label="Conversation"]').boundingBox());
        if (box === null) return yield* Effect.die("no conversation");
        const along = yield* promise(() =>
          page.evaluate(() => {
            const scroller = document.querySelector('[aria-label="Conversation"]');
            const area = scroller?.getBoundingClientRect();
            if (scroller === null || area === undefined) return [];
            return [0.1, 0.3, 0.5, 0.7, 0.9].map(
              (at) =>
                document.elementFromPoint(area.right - 3, area.top + area.height * at) === scroller,
            );
          }),
        );
        expect(along).toStrictEqual([true, true, true, true, true]);
      }),
  );

  it.effect(
    "shows a plugin's strip at the left edge with the session and a reading position that changes with scrolling, ends every place 64 px above the foot of the area in a low window, skips the handlers that add another plugin's item or an item twice with a warning that names the plugin, and keeps the rail",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const { window, page } = yield* railHome("", {
          "notes-ui": notes,
          "thief-ui": thief,
          "twice-ui": twice,
        });
        page.on("console", (message) => void warnings.push(message.text()));
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* Effect.sleep("500 millis");
        yield* Effect.sleep("3 seconds");
        const strip = page.locator("[data-notes-strip]");
        expect(yield* promise(() => strip.count()), warnings.join("\n")).toBe(1);
        const read = () => promise(() => strip.getAttribute("data-notes-strip"));
        const atEnd = yield* read();
        const tall = yield* placesOf(page);
        expect(tall.notes?.left).toBeLessThan(60);
        expect(tall.notes?.right).toBeGreaterThan(300);
        expect(tall.rail?.right).toBeLessThan(60);
        expect(yield* promise(() => strip.getAttribute("data-session"))).toBe(long);
        yield* promise(() => page.mouse.move(1000, 400));
        yield* promise(() => page.mouse.wheel(0, -2000));
        yield* settled(read(), (now) => now !== atEnd);
        for (const [height, foot] of [
          [900, 0],
          [520, 64],
        ] as const) {
          yield* resizedTo(window, 1400, height);
          yield* Effect.sleep("500 millis");
          const places = yield* placesOf(page);
          const least = Math.max(places.height * 0.1, foot, 64);
          for (const place of [places.notes, places.rail]) {
            expect(place?.foot ?? 0).toBeGreaterThanOrEqual(least - 1);
            expect(place?.top ?? 0).toBeGreaterThanOrEqual(places.height * 0.1 - 1);
          }
        }
        expect(warnings.some((line) => line.includes("acme/thief-ui"))).toBe(true);
        expect(warnings.some((line) => line.includes("acme/twice-ui"))).toBe(true);
        expect(
          yield* promise(() => page.locator(`${nav} > div:first-child > button`).count()),
        ).toBe(35);
      }),
  );

  it.effect("puts the rail on the left when a plugin moves it there", () =>
    Effect.gen(function* () {
      const { window, page } = yield* railHome("", { "mover-ui": mover });
      yield* open(window, long);
      yield* resizedTo(window, 1400, 900);
      yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
      const places = yield* placesOf(page);
      expect(places.rail?.left).toBeLessThan(60);
      expect(places.rail?.right).toBeGreaterThan(300);
      yield* promise(() => page.mouse.move(300, 300));
      yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
      yield* settled(look(page), (now) => now.listShown);
      const inside = yield* promise(() =>
        page.evaluate((selector) => {
          const panel = document.querySelector('section[aria-label^="Session "]');
          const list = document.querySelector(`${selector} > div:last-child`);
          const rail = document.querySelector(selector);
          if (panel === null || list === null || rail === null) return null;
          const [p, l, r] = [panel, list, rail].map((each) => each.getBoundingClientRect());
          return {
            listInside: (l?.left ?? 0) >= (p?.left ?? 1) && (l?.right ?? 1e9) <= (p?.right ?? 0),
            opensRight: (l?.left ?? 1e9) <= (r?.left ?? 0) + 1 && (l?.width ?? 0) > 300,
            ticksAtLeft:
              (document
                .querySelector(`${selector} > div:first-child > button`)
                ?.firstElementChild?.getBoundingClientRect().left ?? 1e9) -
                (r?.left ?? 0) <
              12,
          };
        }, nav),
      );
      expect(inside).toStrictEqual({ listInside: true, opensRight: true, ticksAtLeft: true });
    }),
  );

  it.effect(
    "keeps each of two conversations side by side with a rail of its own at the edge of its own Panel, and a click on a tick moves the conversation of the Panel it was made in",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 2400, 560);
        yield* promise(() => sessionRow(window, pair).click({ button: "right" }));
        yield* promise(() => page.getByText("Open to the side").click());
        const right = yield* contentOf(window, 1);
        yield* drag(window, panel(window, 1).getByRole("tab").last(), {
          x: right.x + right.width - 20,
          y: right.y + right.height / 2,
        });
        yield* settled(panels(window), (shown) => shown.length === 3);
        const section = (session: string) =>
          page.locator(`section[aria-label="Session ${session}"]`);
        yield* settled(
          promise(() => section(pair).locator(`${nav} > div:first-child > button`).count()),
          (n) => n === 2,
          "30 seconds",
        );
        yield* settled(
          promise(() => section(long).locator(`${nav} > div:first-child > button`).count()),
          (n) => n === 35,
          "30 seconds",
        );
        const where = (session: string) =>
          promise(() =>
            section(session).evaluate((each, selector) => {
              const scroller = each
                .querySelector('[aria-label="Conversation"]')
                ?.getBoundingClientRect();
              const rail = each.querySelector(selector)?.getBoundingClientRect();
              return {
                gap:
                  scroller !== undefined && rail !== undefined
                    ? scroller.right - rail.right
                    : Number.NaN,
                top: each.querySelector('[aria-label="Conversation"]')?.scrollTop ?? 0,
              };
            }, nav),
          );
        for (const session of [long, pair]) expect((yield* where(session)).gap).toBeCloseTo(8, 0);
        const before = yield* where(long);
        yield* promise(() =>
          section(pair).locator(`${nav} > div:first-child > button`).first().click(),
        );
        yield* Effect.sleep("800 millis");
        expect((yield* where(long)).top).toBe(before.top);
        expect((yield* where(pair)).top).not.toBe(0);
        yield* promise(() => page.mouse.move(10, 10));
        yield* promise(() =>
          section(long).locator(`${nav} > div:first-child > button`).first().click(),
        );
        yield* Effect.sleep("800 millis");
        expect((yield* where(long)).top).not.toBe(before.top);
      }),
  );
});
