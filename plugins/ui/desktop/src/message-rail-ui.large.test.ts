import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type { Page } from "playwright";
import { vi } from "vitest";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  contentOf,
  drag,
  openFromTree,
  panel,
  panels,
  promise,
  resizedTo,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import {
  long,
  messages,
  mover,
  notes,
  pair,
  railHome,
  short,
  thief,
  turn,
  twice,
} from "../test/message-rail.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

const nav = 'nav[aria-label="Your messages"]';

// The rail and the conversation as the window shows them: the ticks with their width, which tick is
// current, where each message's row stands below the top of the view, and whether the list is open.
const look = (page: Page) =>
  promise(() =>
    page.evaluate((selector) => {
      const ticks = [...document.querySelectorAll(`${selector} > div:first-child > button`)];
      const rows = [...document.querySelectorAll(`${selector} [data-row]`)];
      const list = document.querySelector(`${selector} > div:last-child`);
      const scroller = document.querySelector('[aria-label="Conversation"]');
      const users = [...document.querySelectorAll('li[data-type="pico/conversation-ui/user"]')];
      const style = list === null ? null : getComputedStyle(list);
      return {
        ticks: ticks.length,
        current: ticks.findIndex((tick) => tick.getAttribute("aria-current") === "true") + 1,
        wide:
          ticks.findIndex((tick) => tick.firstElementChild?.getBoundingClientRect().width === 18) +
          1,
        rows: rows.map((row) => row.textContent ?? ""),
        listShown: style !== null && style.visibility === "visible" && Number(style.opacity) > 0.99,
        offsets: users.map(
          (user) => user.getBoundingClientRect().top - (scroller?.getBoundingClientRect().top ?? 0),
        ),
        scrollTop: scroller?.scrollTop ?? 0,
      };
    }, nav),
  );

const open = (window: Window, session: string) =>
  Effect.gen(function* () {
    yield* openFromTree(window, session);
    yield* promise(() => window.page.getByRole("textbox", { name: "Message" }).waitFor());
  });

const tick = (page: Page, n: number) =>
  page.locator(`${nav} > div:first-child > button`).nth(n - 1);

const listRow = (page: Page, n: number) => page.locator(`${nav} [data-row]`).nth(n - 1);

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

const closeTo = (actual: number, expected: number, within = 1) =>
  expect(Math.abs(actual - expected)).toBeLessThanOrEqual(within);

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the message rail of the desktop window", (it) => {
  it.effect(
    "shows a tick and a list row for each of 35 messages in a session of over a thousand entries, and a click on a tick or a list row jumps with the row 8 px below the top, the tick wide, the message field untouched and the list closed until the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        const first = yield* look(page);
        expect(first.rows.length).toBe(35);
        expect(first.rows.map((row) => /^\d+/u.exec(row)?.[0])).toStrictEqual(
          Array.from({ length: 35 }, (_, index) => String(index + 1)),
        );
        expect(first.rows[0]).toBe(`1${messages[0]}`);
        expect(first.current).toBe(35);

        const field = page.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("a draft about the tide"));
        yield* promise(() => tick(page, 1).click());
        yield* Effect.sleep("500 millis");
        const jumped = yield* settled(look(page), (now) => now.current === 1 && now.wide === 1);
        // The first row cannot stand lower than the column's own 28 px of padding allows.
        expect(jumped.offsets[0]).toBeGreaterThanOrEqual(7);
        expect(jumped.offsets[0]).toBeLessThanOrEqual(29);
        expect(jumped.wide).toBe(1);
        expect(yield* promise(() => field.innerText())).toBe("a draft about the tide");

        expect((yield* look(page)).listShown).toBe(false);
        yield* promise(() => page.mouse.move(300, 300));
        yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
        yield* settled(look(page), (now) => now.listShown);
        yield* promise(() => listRow(page, 10).click());
        const tenth = yield* settled(look(page), (now) => now.current === 10 && now.wide === 10);
        closeTo(tenth.offsets[9] ?? Number.NaN, 8);
        expect(tenth.wide).toBe(10);
        yield* Effect.sleep("500 millis");
        expect((yield* look(page)).listShown).toBe(false);
        yield* promise(() => page.mouse.move(300, 300));
        yield* Effect.sleep("300 millis");
        yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
        yield* settled(look(page), (now) => now.listShown);
      }),
  );

  it.effect(
    "moves the wide tick from 35 down to 1 in order while the wheel scrolls from the end to the start without drawing a row again, and centers the current message in the list as the pointer enters",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* Effect.sleep("500 millis");
        yield* promise(() => page.mouse.move(1000, 400));
        yield* promise(() =>
          page.evaluate(() => {
            const rows = document.querySelector('[aria-label="Conversation"] [data-through] > ol');
            const redrawn: Array<string> = [];
            const watch = (target: Element, name: string) =>
              new MutationObserver((records) => {
                for (const record of records)
                  if (
                    record.type !== "attributes" ||
                    !/^data-(near|open)$/u.test(record.attributeName ?? "")
                  )
                    redrawn.push(`${name} ${record.type} ${record.attributeName ?? ""}`);
              }).observe(target, {
                childList: true,
                characterData: true,
                attributes: true,
                subtree: true,
              });
            if (rows !== null) watch(rows, "rows");
            const rail = document.querySelector('nav[aria-label="Your messages"]');
            if (rail !== null) watch(rail, "rail");
            Reflect.set(globalThis, "redrawn", redrawn);
          }),
        );
        const seen: Array<number> = [(yield* look(page)).current];
        const samples: Array<string> = [];
        for (let step = 0; step < 400; step++) {
          yield* promise(() => page.mouse.wheel(0, -150));
          yield* Effect.sleep("40 millis");
          const now = yield* look(page);
          if (seen.at(-1) !== now.current) seen.push(now.current);
          samples.push(`${now.scrollTop}:${now.current}`);
          if (samples.at(-2)?.split(":")[0] === String(now.scrollTop) && now.current === 1) break;
        }
        // Message 34 never is current: with the view taller than a message, its row would have to reach the
        // top of the view past the end of the conversation.
        expect(seen, samples.slice(0, 12).join(" ")).toStrictEqual([
          35,
          ...Array.from({ length: 33 }, (_, index) => 33 - index),
        ]);
        const redrawn = yield* promise(() =>
          page.evaluate(() => Reflect.get(globalThis, "redrawn") as ReadonlyArray<string>),
        );
        expect(redrawn.filter((each) => each.startsWith("rows"))).toStrictEqual([]);
        expect(redrawn.filter((each) => each.startsWith("rail")).length).toBeGreaterThan(0);

        yield* promise(() => page.mouse.move(1000, 400));
        for (let step = 0; step < 400; step++) {
          yield* promise(() => page.mouse.wheel(0, 600));
          yield* Effect.sleep("40 millis");
          if ((yield* look(page)).scrollTop === 0) break;
        }
        yield* settled(look(page), (now) => now.current === 35 && now.wide === 35);

        yield* promise(() => page.mouse.move(300, 300));
        yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
        yield* settled(look(page), (now) => now.listShown);
        yield* promise(() => listRow(page, 17).click());
        yield* settled(look(page), (now) => now.current === 17 && now.wide === 17);
        yield* promise(() => page.mouse.move(300, 300));
        yield* Effect.sleep("400 millis");
        yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
        yield* settled(look(page), (now) => now.listShown);
        const centered = yield* promise(() =>
          page.evaluate((selector) => {
            const row = document.querySelector(`${selector} [data-row][data-current]`);
            const other = document.querySelector(`${selector} [data-row]:not([data-current])`);
            const list = row?.parentElement;
            if (!row || !other || !list) return null;
            const box = row.getBoundingClientRect();
            const around = list.getBoundingClientRect();
            return {
              number: row.firstElementChild?.textContent,
              offset: box.top + box.height / 2 - (around.top + around.height / 2),
              color: getComputedStyle(row).color,
              otherColor: getComputedStyle(other).color,
              tick: row.lastElementChild?.getBoundingClientRect().width,
            };
          }, nav),
        );
        expect(centered?.number).toBe("17");
        expect(Math.abs(centered?.offset ?? 999)).toBeLessThan(20);
        expect(centered?.color).not.toBe(centered?.otherColor);
        expect(centered?.tick).toBe(18);
      }),
  );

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
    "adds a tick for a message sent from the field and none for a notice, and shows the ticks of a session read before once pico has stopped and the window has reloaded, where a click on the first jumps",
    () =>
      Effect.gen(function* () {
        const { window, page, script, daemon } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* promise(() => page.getByRole("textbox", { name: "Message" }).click());
        yield* promise(() => page.keyboard.type("one more thing about the harbor"));
        yield* promise(() => page.keyboard.press("Enter"));
        const sent = yield* settled(look(page), (now) => now.ticks === 36, "30 seconds");
        yield* settled(look(page), (now) => now.current === 36 && now.wide === 36);
        expect(sent.rows[35]).toBe("36one more thing about the harbor");
        yield* script("pico/transcript/write", {
          session: long,
          entries: [
            {
              kind: "input",
              key: "01KDVDNAZ9GMVY4WD7SY5WNOT1",
              data: { from: "pico/jobs", text: "A job finished", notice: true },
            },
          ],
        });
        yield* Effect.sleep("1500 millis");
        expect((yield* look(page)).ticks).toBe(36);

        yield* daemon.stop;
        yield* promise(() => page.reload());
        yield* settled(look(page), (now) => now.ticks === 36, "60 seconds");
        yield* promise(() => page.mouse.move(300, 300));
        yield* promise(() => tick(page, 1).click());
        const jumped = yield* settled(look(page), (now) => now.current === 1 && now.wide === 1);
        expect(jumped.offsets[0]).toBeLessThanOrEqual(29);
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
    "opens the list when the pointer is anywhere on the rail, also at its top and its bottom with 3 messages, and not just outside it",
    () =>
      Effect.gen(function* () {
        const { window, page, script } = yield* railHome();
        yield* script("pico/transcript/write", {
          session: pair,
          entries: turn(6) as unknown as Schema.Json,
        });
        yield* open(window, pair);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 3, "60 seconds");
        yield* Effect.sleep("500 millis");
        const box = yield* promise(() => page.locator(nav).boundingBox());
        if (box === null) return yield* Effect.die("no rail");
        const x = box.x + box.width / 2;
        for (const y of [box.y + 1, box.y + box.height - 1, box.y + box.height / 2]) {
          yield* promise(() => page.mouse.move(300, 300));
          yield* settled(look(page), (now) => !now.listShown);
          yield* promise(() => page.mouse.move(x, y));
          yield* settled(look(page), (now) => now.listShown);
        }
        yield* promise(() => page.mouse.move(300, 300));
        yield* settled(look(page), (now) => !now.listShown);
        for (const y of [box.y - 4, box.y + box.height + 4]) {
          yield* promise(() => page.mouse.move(x, y));
          yield* Effect.sleep("400 millis");
          expect((yield* look(page)).listShown).toBe(false);
        }
        expect(
          yield* promise(() =>
            page.evaluate(
              ([px, py]) =>
                document
                  .elementFromPoint(px as number, py as number)
                  ?.closest('[aria-label="Conversation"]') !== null,
              [x, box.y - 4],
            ),
          ),
        ).toBe(true);
      }),
  );

  it.effect(
    "keeps the last tick and the current tick inside the rail with 400 messages in a normal window",
    () =>
      Effect.gen(function* () {
        const { window, page, script, project, workspace } = yield* railHome();
        const many = "01KDVDNA006WS0A7AS7VS1T4S9";
        yield* script("pico/loop/create", {
          id: many,
          cwd: project,
          model: { provider: "anthropic", model: "claude-haiku-4-5" },
        });
        yield* script("pico/workspaces/open", { workspace, session: many });
        yield* script("pico/transcript/write", {
          session: many,
          entries: Array.from({ length: 400 }, (_, index) => ({
            kind: "input",
            key: `01KDVDNAZ9GMVY4WD7SY5W${String(index + 1000)}`,
            data: { from: "pico/server", text: `Harbor message ${index + 1}` },
          })) as unknown as Schema.Json,
        });
        yield* open(window, many);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 400, "60 seconds");
        yield* Effect.sleep("500 millis");
        const found = yield* promise(() =>
          page.evaluate((selector) => {
            const rail = document.querySelector(selector)?.getBoundingClientRect();
            const ticks = [
              ...document.querySelectorAll(`${selector} > div:first-child > button`),
            ].map((button) => ({
              box: button.firstElementChild?.getBoundingClientRect(),
              current: button.getAttribute("aria-current") === "true",
            }));
            const last = ticks.at(-1);
            const current = ticks.find((each) => each.current);
            const inside = (box: DOMRect | undefined) =>
              rail !== undefined &&
              box !== undefined &&
              box.top >= rail.top - 1 &&
              box.bottom <= rail.bottom + 1;
            return {
              count: ticks.length,
              railHeight: rail?.height ?? 0,
              last: inside(last?.box),
              current: inside(current?.box),
              lastIsCurrent: last?.current === true,
            };
          }, nav),
        );
        expect(found.railHeight).toBeLessThan(800);
        expect(found).toMatchObject({ count: 400, last: true, current: true, lastIsCurrent: true });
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
