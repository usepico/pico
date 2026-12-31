import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import type { Page } from "playwright";
import { vi } from "vitest";
import { BuiltApp, type Window } from "../test/electron.ts";
import { keysButton, mod, press } from "../test/keys-home.ts";
import { panels, promise, resizedTo, settled } from "../test/layout-window.ts";
import { long, look, messages, open, panelOf, railHome, tick } from "../test/message-rail.ts";
import { boxOf, rowsOf } from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

vi.setConfig({ testTimeout: 300_000 });

const off = '[plugins."@usepico/message-rail-ui"]\nenabled = false\n';
const button = (page: Page) => page.locator("[data-latest]");

// The conversation's position and the button as the window shows them.
const view = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const scroller = document.querySelector('[aria-label="Conversation"]');
      const latest = document.querySelector("[data-latest]");
      const style = latest === null ? null : getComputedStyle(latest);
      const box = latest?.getBoundingClientRect();
      const area = scroller?.getBoundingClientRect();
      const field = document.querySelector("[data-autofocus]");
      const active = document.activeElement;
      const rects = (selector: string) =>
        [...document.querySelectorAll(selector)].map((each) => each.getBoundingClientRect());
      const rail = rects('nav[aria-label="Your messages"]')[0];
      const area0 = scroller?.getBoundingClientRect();
      const replies = [
        ...document.querySelectorAll('li[data-type="pico/conversation-ui/assistant"]'),
      ];
      const reply = replies.at(-1)?.getBoundingClientRect();
      const inView = replies.filter((each) => {
        const box0 = each.getBoundingClientRect();
        return area0 !== undefined && box0.bottom > area0.top && box0.top < area0.bottom;
      });
      const streamed = (inView.at(-1)?.textContent ?? "").match(/Streamed part (\d+)\./g) ?? [];
      return {
        scrollTop: scroller?.scrollTop ?? Number.NaN,
        opacity: style === null ? null : Number(style.opacity),
        visibility: style?.visibility ?? null,
        box:
          box === undefined || area === undefined
            ? null
            : {
                width: box.width,
                height: box.height,
                right: area.right - box.right,
                foot: area.bottom - box.bottom,
              },
        onButton: active === latest && latest !== null,
        onField: active === field && field !== null,
        activeVisible:
          active !== null &&
          active !== document.body &&
          getComputedStyle(active).visibility === "visible",
        overlapsRail:
          box !== undefined &&
          rail !== undefined &&
          box.left < rail.right &&
          box.right > rail.left &&
          box.top < rail.bottom &&
          box.bottom > rail.top,
        newestStreamed: Math.max(0, ...streamed.map((each) => Number.parseInt(each.slice(14)))),
        lastReplyShown:
          reply !== undefined && area !== undefined && reply.bottom <= area.bottom + 1,
      };
    }),
  );

type View = Effect.Success<ReturnType<typeof view>>;
const shown = (now: View) => now.visibility === "visible" && now.opacity === 1;
const hidden = (now: View) => now.visibility === "hidden" && now.opacity === 0;

const wheel = (page: Page, delta: number) =>
  Effect.gen(function* () {
    const box = yield* promise(() =>
      page.locator('[aria-label="Conversation"]').evaluate((each) => {
        const { left, top, width, height } = each.getBoundingClientRect();
        return { x: left + width / 2, y: top + height / 2 };
      }),
    );
    yield* promise(() => page.mouse.move(box.x, box.y));
    yield* promise(() => page.mouse.wheel(0, delta));
  });

// The elements Shift+Tab stops on in turn, from the message field, until the focus has gone round.
const tabStops = (page: Page) =>
  promise(async () => {
    await page.getByRole("textbox", { name: "Message" }).focus();
    const stops: Array<string> = [];
    for (let step = 0; step < 3; step++) {
      await page.keyboard.press("Shift+Tab");
      stops.push(
        await page.evaluate(() => {
          const active = document.activeElement;
          return active?.hasAttribute("data-latest")
            ? "latest"
            : `${active?.tagName ?? ""} ${active?.getAttribute("aria-label") ?? ""}`;
        }),
      );
    }
    await page.getByRole("textbox", { name: "Message" }).focus();
    return stops;
  });

// A click in the page, as the rail's list opens under the pointer and covers the tick it is over.
const jumpTick = (page: Page, n: number) =>
  promise(() => tick(page, n).evaluate((each: HTMLElement) => each.click()));

const atEnd = (page: Page) => settled(view(page), (now) => now.scrollTop === 0, "20 seconds");

// Types a message into the search box that opens on Mod+K and takes its first row, a jump by conversationAt.
const jumpByMessage = (window: Window, text: string) =>
  Effect.gen(function* () {
    yield* promise(() => keysButton(window).waitFor());
    yield* Effect.repeat(
      press(window, mod("k")).pipe(
        Effect.andThen(
          promise(() =>
            boxOf(window)
              .waitFor({ timeout: 3000 })
              .then(
                () => true,
                () => false,
              ),
          ),
        ),
      ),
      { until: (opened) => opened },
    );
    yield* promise(() => window.page.getByRole("combobox", { name: "Search" }).fill(text));
    yield* settled(
      rowsOf(window),
      (groups) => groups.at(-1)?.group === "Messages" && (groups.at(-1)?.rows.length ?? 0) > 0,
      "20 seconds",
    );
    for (let step = 0; step < 30; step++) {
      const groups = yield* rowsOf(window);
      const last = groups.at(-1);
      if (last?.group === "Messages" && last.rows[0]?.selected === true) break;
      yield* press(window, "ArrowDown");
    }
    yield* press(window, "Enter");
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the jump to latest button of the desktop window", (it) => {
  it.effect(
    "shows at more than 80 px from the end and not within it, takes no focus while hidden, and brings the view from the first message to the real end with the typed text and the focus where they were, while the wheel or a new jump during the glide wins",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* Effect.sleep("500 millis");

        const start = yield* settled(view(page), hidden);
        expect(start.scrollTop).toBe(0);
        expect(yield* tabStops(page)).not.toContain("latest");

        yield* wheel(page, -60);
        yield* settled(view(page), (now) => now.scrollTop < 0);
        yield* Effect.sleep("500 millis");
        const near = yield* view(page);
        expect(near.scrollTop).toBeLessThan(0);
        expect(near.scrollTop).toBeGreaterThan(-80);
        expect(hidden(near)).toBe(true);
        yield* wheel(page, -240);
        const far = yield* settled(view(page), shown);
        expect(far.scrollTop).toBeLessThan(-80);
        expect(far.box).toMatchObject({ width: 36, height: 36 });
        expect(Math.abs((far.box?.right ?? 0) - 8)).toBeLessThanOrEqual(1);
        expect(Math.abs((far.box?.foot ?? 0) - 12)).toBeLessThanOrEqual(1);
        expect(far.overlapsRail).toBe(false);
        expect(
          yield* promise(() => page.getByRole("button", { name: "Jump to latest" }).count()),
        ).toBe(1);
        const stops = yield* tabStops(page);
        expect(stops, stops.join(" | ")).toContain("latest");
        yield* wheel(page, 100000);
        const leaving = yield* promise(() =>
          page.evaluate(() => {
            const latest = document.querySelector("[data-latest]");
            const at = latest?.getBoundingClientRect();
            if (latest === null || at === undefined) return null;
            const top = document.elementFromPoint(at.left + 18, at.top + 18);
            return {
              open: top?.closest("[data-latest]") !== null,
              away: latest.hasAttribute("data-away"),
            };
          }),
        );
        expect(leaving?.open).toBe(false);
        yield* settled(view(page), hidden);

        const field = page.getByRole("textbox", { name: "Message" });
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("a draft about the tide"));
        yield* promise(() =>
          field.evaluate((each) => {
            Reflect.set(globalThis, "blurs", 0);
            each.addEventListener("blur", () =>
              Reflect.set(globalThis, "blurs", Number(Reflect.get(globalThis, "blurs")) + 1),
            );
          }),
        );
        yield* jumpTick(page, 1);
        yield* settled(look(page), (now) => now.current === 1);
        yield* settled(view(page), shown);
        yield* promise(() => button(page).click());
        const arrived = yield* atEnd(page);
        yield* Effect.sleep("3 seconds");
        const later = yield* view(page);
        expect(later.scrollTop).toBe(0);
        expect(arrived.scrollTop).toBe(0);
        yield* settled(view(page), hidden);
        expect((yield* look(page)).current).toBe(35);
        expect(later.onField).toBe(true);
        expect(yield* promise(() => page.evaluate(() => Reflect.get(globalThis, "blurs")))).toBe(0);
        expect(
          yield* promise(() =>
            field.evaluate((each) => [...each.children].map((line) => line.textContent).join("\n")),
          ),
        ).toBe("a draft about the tide");

        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);
        yield* promise(() => button(page).focus());
        yield* press(window, "Enter");
        yield* atEnd(page);
        const keyed = yield* settled(view(page), hidden);
        expect(keyed.onField).toBe(true);
        expect(keyed.activeVisible).toBe(true);

        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);
        const onButton = yield* promise(async () => {
          const box = await button(page).boundingBox();
          await page.mouse.move((box?.x ?? 0) + 18, (box?.y ?? 0) + 18);
          await page.mouse.down();
          await page.mouse.up();
          return page.evaluate(() => {
            const latest = document.querySelector("[data-latest]");
            return latest === null
              ? null
              : `${getComputedStyle(latest).pointerEvents} ${getComputedStyle(latest).visibility}`;
          });
        });
        expect(onButton).toMatch(/^none /);
        yield* settled(view(page), (now) => now.visibility === "hidden");
        yield* promise(() => page.mouse.wheel(0, -400));
        const kept = yield* view(page);
        yield* Effect.sleep("1500 millis");
        const wheeled = yield* view(page);
        expect(wheeled.scrollTop).toBeLessThan(-80);
        expect(Math.abs(wheeled.scrollTop - kept.scrollTop)).toBeLessThan(600);

        const held = yield* promise(() =>
          page.evaluate(() => {
            const scroller = document.querySelector('[aria-label="Conversation"]');
            document.querySelector<HTMLElement>("[data-latest]")?.click();
            scroller?.dispatchEvent(new WheelEvent("wheel", { deltaY: -100 }));
            return scroller?.scrollTop ?? Number.NaN;
          }),
        );
        yield* Effect.sleep("1500 millis");
        const stayed = yield* view(page);
        expect(stayed.scrollTop).toBeLessThan(-80);
        expect(Math.abs(stayed.scrollTop - held)).toBeLessThan(2);

        yield* promise(() => button(page).click());
        yield* jumpTick(page, 5);
        const current = yield* settled(look(page), (now) => now.current === 5);
        yield* Effect.sleep("1500 millis");
        const jumped = yield* look(page);
        expect(jumped.current).toBe(5);
        expect(jumped.scrollTop).toBeLessThan(-80);
        expect(Math.abs((jumped.offsets[4] ?? Number.NaN) - 8)).toBeLessThanOrEqual(1);
        expect(current.scrollTop).toBeLessThan(0);

        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("sent while it glides"));
        yield* promise(async () => {
          const box = await button(page).boundingBox();
          await page.mouse.move((box?.x ?? 0) + 18, (box?.y ?? 0) + 18);
          await page.mouse.down();
          await page.mouse.up();
          await page.keyboard.press("Enter");
        });
        yield* Effect.sleep("1500 millis");
        expect((yield* view(page)).scrollTop).toBe(0);
      }),
  );

  it.effect(
    "ends at the real end while a reply streams in, shows the newest text afterwards, and lands at once under reduced motion",
    () =>
      Effect.gen(function* () {
        const { window, page, script } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 1400, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);

        let written = 0;
        const stream = Effect.gen(function* () {
          for (;;) {
            written++;
            yield* script("pico/transcript/write", {
              session: long,
              entries: [
                {
                  kind: "model-result",
                  data: {
                    _tag: "Reply",
                    model: { provider: "anthropic", model: "claude-haiku-4-5" },
                    content: [{ type: "text", text: `Streamed part ${written}. `.repeat(40) }],
                    stop: "end",
                    usage: { input: 1, output: 1, cacheRead: 0, cacheWrite: 0 },
                    seen: 1,
                  },
                },
              ] as unknown as Schema.Json,
            });
            yield* Effect.sleep("150 millis");
          }
        });
        const writer = yield* Effect.forkChild(stream);
        yield* Effect.sleep("600 millis");
        const writtenAtPress = written;
        yield* promise(() => button(page).click());
        yield* atEnd(page);
        yield* Effect.sleep("1 second");
        const streaming = yield* view(page);
        expect(streaming.scrollTop).toBe(0);
        expect(streaming.lastReplyShown).toBe(true);
        expect(streaming.newestStreamed).toBeGreaterThan(writtenAtPress);
        yield* Fiber.interrupt(writer);
        expect(written).toBeGreaterThan(3);
        expect((yield* view(page)).scrollTop).toBe(0);

        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);
        const growing = yield* promise(() =>
          page.evaluate(
            () =>
              new Promise<number>((done) => {
                const scroller = document.querySelector('[aria-label="Conversation"]');
                const column = document.querySelector<HTMLElement>("[data-through]");
                document.querySelector<HTMLElement>("[data-latest]")?.click();
                const began = performance.now();
                const grow = (now: number) => {
                  const passed = now - began;
                  if (column !== null) column.style.paddingBottom = `${28 + 4.5 * passed}px`;
                  if (passed < 1000) return requestAnimationFrame(grow);
                  const top = scroller?.scrollTop ?? Number.NaN;
                  if (column !== null) column.style.paddingBottom = "";
                  return done(top);
                };
                requestAnimationFrame(grow);
              }),
          ),
        );
        expect(growing).toBe(0);

        yield* promise(() => page.emulateMedia({ reducedMotion: "reduce" }));
        yield* jumpTick(page, 1);
        yield* settled(view(page), shown);
        const landed = yield* promise(() =>
          page.evaluate(() => {
            document.querySelector<HTMLElement>("[data-latest]")?.click();
            return document.querySelector('[aria-label="Conversation"]')?.scrollTop ?? Number.NaN;
          }),
        );
        expect(landed).toBe(0);
      }),
  );

  it.effect(
    "works without the message rail and in a Panel 500 px wide, by a jump from the search box, and shows nowhere on the page of a new session",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome(off);
        yield* open(window, long);
        yield* panelOf(window, 500);
        yield* settled(view(page), hidden);
        expect((yield* view(page)).scrollTop).toBe(0);
        yield* jumpByMessage(window, messages[0] ?? "");
        yield* settled(view(page), (now) => now.scrollTop < -2000 && shown(now));
        expect((yield* view(page)).overlapsRail).toBe(false);
        yield* promise(() => button(page).click());
        yield* atEnd(page);
        yield* Effect.sleep("3 seconds");
        const back = yield* settled(view(page), hidden);
        expect(back.scrollTop).toBe(0);

        yield* wheel(page, -300);
        yield* settled(view(page), shown);
        yield* panelOf(window, 360);
        yield* settled(view(page), shown);
        const aimed = yield* promise(() =>
          page.evaluate(() => {
            const scroller = document.querySelector<HTMLElement>('[aria-label="Conversation"]');
            const latest = document.querySelector("[data-latest]")?.getBoundingClientRect();
            if (scroller === null || latest === undefined) return null;
            const spot = { x: latest.left + 4, y: latest.top + latest.height / 2 };
            const footers = [...document.querySelectorAll<HTMLElement>("[data-footer]")].filter(
              (each) => {
                const box = each.getBoundingClientRect();
                return box.left < spot.x && box.right > spot.x && box.height > 0;
              },
            );
            const off = (each: HTMLElement) => {
              const box = each.getBoundingClientRect();
              return box.top + box.height / 2 - spot.y;
            };
            const footer = footers.sort((one, two) => Math.abs(off(one)) - Math.abs(off(two)))[0];
            if (footer === undefined) return null;
            for (let step = 0; step < 5; step++) scroller.scrollTop += off(footer);
            const now = footer.getBoundingClientRect();
            const parent = footer.parentElement?.getBoundingClientRect();
            return {
              spot,
              hover: { x: now.left + 2, y: now.top + now.height / 2 },
              covers: now.top <= spot.y && now.bottom >= spot.y,
              parentCovers: parent !== undefined && parent.top <= spot.y && parent.bottom >= spot.y,
            };
          }),
        );
        expect(aimed?.covers).toBe(true);
        yield* promise(() => page.mouse.move(aimed?.hover.x ?? 0, aimed?.hover.y ?? 0));
        yield* Effect.sleep("300 millis");
        const atButton = yield* promise(() =>
          page.evaluate(
            (spot) => document.elementFromPoint(spot.x, spot.y)?.closest("[data-latest]") !== null,
            aimed?.spot ?? { x: 0, y: 0 },
          ),
        );
        expect(atButton).toBe(true);
        yield* settled(view(page), shown);
        yield* promise(() => page.getByRole("textbox", { name: "Message" }).click());
        yield* promise(() => page.keyboard.type("@"));
        const under = yield* settled(
          promise(() =>
            page.evaluate(() => {
              const latest = document.querySelector("[data-latest]")?.getBoundingClientRect();
              const popup = [...document.querySelectorAll("*")]
                .find((each) => {
                  const style = getComputedStyle(each);
                  return (
                    style.position === "fixed" &&
                    style.zIndex === "1000" &&
                    each.getBoundingClientRect().width > 0
                  );
                })
                ?.getBoundingClientRect();
              if (latest === undefined || popup === undefined) return null;
              const x = Math.max(latest.left, popup.left) + 1;
              const y = Math.max(latest.top, popup.top) + 1;
              const overlap =
                x < Math.min(latest.right, popup.right) &&
                y < Math.min(latest.bottom, popup.bottom);
              return {
                rects: JSON.stringify([latest, popup]),
                overlap,
                covered: document.elementFromPoint(x, y)?.closest("[data-latest]") === null,
              };
            }),
          ),
          (now) => now !== null,
        );
        expect(under?.overlap, under?.rects).toBe(true);
        expect(under?.covered).toBe(true);
        yield* press(window, "Escape");

        yield* promise(() => page.getByRole("button", { name: "New session" }).first().click());
        yield* settled(
          promise(() => page.locator('section[data-page="new"]').count()),
          (n) => n === 1,
        );
        expect(yield* promise(() => page.locator("[data-latest]").count())).toBe(0);
        yield* settled(panels(window), (shownPanels) => shownPanels.length >= 1);
      }),
  );

  it.effect(
    "shows on a touch screen, where the strips are hidden, after a swipe, and a tap brings the view to the end",
    () =>
      Effect.gen(function* () {
        const { window, page } = yield* railHome();
        yield* open(window, long);
        yield* resizedTo(window, 900, 900);
        yield* settled(look(page), (now) => now.ticks === 35, "60 seconds");
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const touch = (type: "touchStart" | "touchMove" | "touchEnd", x: number, y: number) =>
          promise(() =>
            cdp.send("Input.dispatchTouchEvent", {
              type,
              touchPoints: type === "touchEnd" ? [] : [{ x, y }],
            }),
          );
        const coarse = yield* promise(() =>
          page.evaluate(() => matchMedia("(pointer: coarse)").matches),
        );
        expect(coarse).toBe(true);
        const sides = yield* promise(() =>
          page.evaluate(
            () => getComputedStyle(document.querySelector("[data-sides]") as Element).display,
          ),
        );
        expect(sides).toBe("none");
        expect(hidden(yield* view(page))).toBe(true);

        yield* touch("touchStart", 600, 200);
        for (let step = 1; step <= 20; step++) yield* touch("touchMove", 600, 200 + step * 30);
        yield* touch("touchEnd", 600, 800);
        const far = yield* settled(view(page), (now) => now.scrollTop < -300 && shown(now));
        expect(far.overlapsRail).toBe(false);
        const box = yield* promise(() => button(page).boundingBox());
        expect(box).not.toBeNull();
        const x = (box?.x ?? 0) + 18;
        const y = (box?.y ?? 0) + 18;
        yield* touch("touchStart", x, y);
        yield* touch("touchEnd", x, y);
        yield* atEnd(page);
        yield* settled(view(page), hidden);
      }),
  );
});
