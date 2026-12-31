import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import { vi } from "vitest";
import { BuiltApp } from "../test/electron.ts";
import { promise, resizedTo, settled } from "../test/layout-window.ts";
import {
  closeTo,
  listRow,
  long,
  look,
  messages,
  nav,
  open,
  pair,
  railHome,
  tick,
  turn,
} from "../test/message-rail.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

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
        closeTo(jumped.offsets[0] ?? Number.NaN, 8);
        expect(jumped.wide).toBe(1);
        expect(yield* promise(() => field.innerText())).toBe("a draft about the tide");

        const closed = yield* look(page);
        expect(closed.listShown).toBe(false);
        expect(closed.listPointer).toBe("none");
        yield* promise(() => page.mouse.move(300, 300));
        yield* promise(() => page.locator(`${nav} > div:first-child`).hover());
        yield* settled(look(page), (now) => now.listShown);
        yield* promise(() => listRow(page, 10).click());
        const tenth = yield* settled(look(page), (now) => now.current === 10 && now.wide === 10);
        closeTo(tenth.offsets[9] ?? Number.NaN, 8);
        expect(tenth.wide).toBe(10);
        yield* Effect.sleep("500 millis");
        const dismissed = yield* look(page);
        expect(dismissed.listShown).toBe(false);
        expect(dismissed.listPointer).toBe("none");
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

  const withMessages = (count: number) =>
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
        entries: Array.from({ length: count }, (_, index) => ({
          kind: "input",
          key: `01KDVDNAZ9GMVY4WD7SY5W${String(index + 1000)}`,
          data: { from: "pico/server", text: `Harbor message ${index + 1}` },
        })) as unknown as Schema.Json,
      });
      yield* open(window, many);
      yield* resizedTo(window, 1400, 900);
      yield* settled(look(page), (now) => now.ticks === count, "60 seconds");
      yield* Effect.sleep("500 millis");
      return page;
    });

  it.effect(
    "keeps the last tick and the current tick inside the rail with 400 messages in a normal window",
    () =>
      Effect.gen(function* () {
        const page = yield* withMessages(400);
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
    "draws 200 messages as one even bar: each idle tick is opaque and touches the next with no gap",
    () =>
      Effect.gen(function* () {
        const page = yield* withMessages(200);
        const found = yield* promise(() =>
          page.evaluate((selector) => {
            const marks = [
              ...document.querySelectorAll(`${selector} > div:first-child > button`),
            ].flatMap((button) => (button.firstElementChild ? [button.firstElementChild] : []));
            const idle = marks.filter((mark) => !mark.hasAttribute("data-current"));
            return {
              gaps: marks
                .slice(1)
                .map(
                  (mark, index) =>
                    mark.getBoundingClientRect().top -
                    (marks[index]?.getBoundingClientRect().bottom ?? 0),
                ),
              colors: [...new Set(idle.map((mark) => getComputedStyle(mark).backgroundColor))],
            };
          }, nav),
        );
        expect(Math.max(...found.gaps)).toBeLessThanOrEqual(0.5);
        expect(found.colors).toHaveLength(1);
        expect(found.colors[0]).not.toMatch(/\/|rgba|oklab\(.*,/u);
      }),
  );

  it.effect(
    "keeps 130 messages as separate ticks, each 2 px high with a gap of at least 1 px",
    () =>
      Effect.gen(function* () {
        const page = yield* withMessages(130);
        const found = yield* promise(() =>
          page.evaluate((selector) => {
            const marks = [
              ...document.querySelectorAll(`${selector} > div:first-child > button`),
            ].flatMap((button) => (button.firstElementChild ? [button.firstElementChild] : []));
            const idle = marks.filter((mark) => !mark.hasAttribute("data-current"));
            return {
              heights: idle.map((mark) => mark.getBoundingClientRect().height),
              gaps: marks
                .slice(1)
                .map(
                  (mark, index) =>
                    mark.getBoundingClientRect().top -
                    (marks[index]?.getBoundingClientRect().bottom ?? 0),
                ),
            };
          }, nav),
        );
        expect(Math.min(...found.heights)).toBeGreaterThanOrEqual(1.99);
        expect(Math.max(...found.heights)).toBeLessThanOrEqual(2.01);
        expect(Math.min(...found.gaps)).toBeGreaterThanOrEqual(0.99);
      }),
  );

  it.effect(
    "paints the current tick in the middle of a dense bar over its neighbors for its whole height",
    () =>
      Effect.gen(function* () {
        const page = yield* withMessages(200);
        yield* promise(() =>
          page.evaluate((selector) => {
            document
              .querySelectorAll<HTMLElement>(`${selector} > div:first-child > button`)[99]
              ?.click();
          }, nav),
        );
        yield* settled(
          promise(() =>
            page.evaluate(
              (selector) =>
                document
                  .querySelectorAll(`${selector} > div:first-child > button`)[99]
                  ?.getAttribute("aria-current") ?? "",
              nav,
            ),
          ),
          (now) => now === "true",
          "20 seconds",
        );
        const found = yield* promise(() =>
          page.evaluate((selector) => {
            const mark =
              document.querySelectorAll(`${selector} > div:first-child > button`)[99]
                ?.firstElementChild ?? undefined;
            const box = mark?.getBoundingClientRect();
            if (mark === undefined || box === undefined) return [];
            const next = mark.parentElement?.nextElementSibling?.firstElementChild;
            const nextTop = next?.getBoundingClientRect().top ?? box.bottom;
            const at = [box.top + 0.1, (box.top + box.bottom) / 2];
            if (nextTop < box.bottom - 0.1) at.push((nextTop + box.bottom) / 2);
            return at.map((y) => document.elementFromPoint(box.left + box.width / 2, y) === mark);
          }, nav),
        );
        expect(found.length).toBeGreaterThanOrEqual(2);
        expect(found).not.toContain(false);
      }),
  );
});
