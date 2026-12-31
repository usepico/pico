import { expect } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Page } from "playwright";
import { promise, settled } from "./layout-window.ts";
import { look, tick } from "./message-rail.ts";

export const button = (page: Page) => page.locator("[data-latest]");

// The conversation's position and the button as the window shows them.
export const view = (page: Page) =>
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
        holding: scroller?.hasAttribute("data-holding") ?? false,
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

export type View = Effect.Success<ReturnType<typeof view>>;
export const shown = (now: View) => now.visibility === "visible" && now.opacity === 1;
export const hidden = (now: View) => now.visibility === "hidden" && now.opacity === 0;

export const wheel = (page: Page, delta: number) =>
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

// A click in the page, as the rail's list opens under the pointer and covers the tick it is over.
export const jumpTick = (page: Page, n: number) =>
  promise(() => tick(page, n).evaluate((each: HTMLElement) => each.click()));

export const atEnd = (page: Page) =>
  settled(view(page), (now) => now.scrollTop === 0, "20 seconds");

export const field = (page: Page) => page.getByRole("textbox", { name: "Message" });

// Sends the text from the message field, by Enter or by the Send button.
export const typed = async (page: Page, text: string, how: "enter" | "button") => {
  await field(page).fill(text);
  if (how === "enter") await page.keyboard.press("Enter");
  else await page.getByRole("button", { name: "Send", exact: true }).click();
};

export const sendFrom = (page: Page, text: string, how: "enter" | "button") =>
  promise(() => typed(page, text, how));

// Whether the user's row with the text stands inside the conversation's view.
export const rowShown = (page: Page, text: string) =>
  promise(() =>
    page.evaluate((words) => {
      const area = document.querySelector('[aria-label="Conversation"]')?.getBoundingClientRect();
      const row = [...document.querySelectorAll('li[data-type="pico/conversation-ui/user"]')].find(
        (each) => (each.textContent ?? "").includes(words),
      );
      const box = row?.getBoundingClientRect();
      return (
        area !== undefined &&
        box !== undefined &&
        box.top >= area.top - 1 &&
        box.bottom <= area.bottom + 1
      );
    }, text),
  );

// The tick that is current and how many there are.
const current = (page: Page) => look(page).pipe(Effect.map((now) => [now.current, now.ticks]));

// The first user row that stands whole in the view, and where its top stands below the view's top.
export const anchor = (page: Page) =>
  promise(() =>
    page.evaluate(() => {
      const area = document.querySelector('[aria-label="Conversation"]')?.getBoundingClientRect();
      for (const row of document.querySelectorAll('li[data-type="pico/conversation-ui/user"]')) {
        const box = row.getBoundingClientRect();
        if (area !== undefined && box.top >= area.top + 20 && box.bottom <= area.bottom)
          return { seqs: row.getAttribute("data-seqs") ?? "", top: box.top - area.top };
      }
      return null;
    }),
  );

export const anchorTop = (page: Page, seqs: string) =>
  promise(() =>
    page.evaluate((each) => {
      const area = document.querySelector('[aria-label="Conversation"]')?.getBoundingClientRect();
      const row = document.querySelector(`li[data-seqs="${each}"]`)?.getBoundingClientRect();
      return area === undefined || row === undefined ? null : row.top - area.top;
    }, seqs),
  );

// scrollTop on each animation frame for 1.5 s, started before the page.evaluate it is given returns.
export const sampling = (page: Page) =>
  page.evaluate(
    () =>
      new Promise<ReadonlyArray<number>>((done) => {
        const scroller = document.querySelector('[aria-label="Conversation"]');
        const seen: Array<number> = [];
        const began = performance.now();
        const frame = () => {
          seen.push(scroller?.scrollTop ?? Number.NaN);
          if (performance.now() - began < 1500) requestAnimationFrame(frame);
          else done(seen);
        };
        frame();
      }),
  );

export const replyShown = (page: Page, text: string) =>
  promise(() =>
    page.evaluate((words) => {
      const area = document.querySelector('[aria-label="Conversation"]')?.getBoundingClientRect();
      const row = [
        ...document.querySelectorAll('li[data-type="pico/conversation-ui/assistant"]'),
      ].find((each) => (each.textContent ?? "").includes(words));
      const box = row?.getBoundingClientRect();
      return (
        area !== undefined &&
        box !== undefined &&
        box.top >= area.top - 1 &&
        box.bottom <= area.bottom + 1
      );
    }, `Reply to: ${text}`),
  );

export const atTheEnd = (page: Page, text: string) =>
  Effect.gen(function* () {
    yield* promise(() => page.getByText(`Reply to: ${text}`).waitFor({ timeout: 20_000 }));
    const state = Effect.all([
      view(page),
      rowShown(page, text),
      replyShown(page, text),
      current(page),
    ]);
    const ok = ([now, row, reply, [at, ticks]]: Effect.Success<typeof state>) =>
      now.scrollTop === 0 && hidden(now) && row && reply && at === ticks;
    yield* settled(state, ok, "20 seconds");
    yield* Effect.sleep("3 seconds");
    const [now, row, reply, [at, ticks]] = yield* state;
    expect(now.scrollTop).toBe(0);
    expect(hidden(now)).toBe(true);
    expect(row).toBe(true);
    expect(reply).toBe(true);
    expect(at).toBe(ticks);
  });
