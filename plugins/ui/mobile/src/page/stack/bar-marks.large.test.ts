import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Browser, type Page, webkit } from "playwright";
import { styles } from "../../shell.ts";

let browser: Browser;
let page: Page;

beforeAll(async () => {
  browser = await webkit.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 600 } });
  await page.setContent(
    `<style>${styles}</style><header id="bar"><button class="pico-bar-button"></button><h1 class="pico-bar-title"><span class="pico-bar-name"></span><span class="pico-bar-dot"></span></h1><button class="pico-bar-button pico-bar-text">Pair</button></header>`,
  );
}, 120_000);
afterAll(() => browser.close());

const show = (title: string, unsaved: boolean) =>
  page.evaluate(
    ([name, marked]) => {
      const heading = document.querySelector(".pico-bar-title");
      const text = document.querySelector(".pico-bar-name");
      if (heading === null || text === null) return;
      text.textContent = name as string;
      heading.toggleAttribute("data-unsaved", marked as boolean);
    },
    [title, unsaved] as const,
  );

const measure = () =>
  page.evaluate(() => {
    const rect = (selector: string) => document.querySelector(selector)?.getBoundingClientRect();
    const name = rect(".pico-bar-name");
    const dot = rect(".pico-bar-dot");
    const text = document.querySelector(".pico-bar-name");
    return {
      nameLeft: name?.left ?? 0,
      nameWidth: name?.width ?? 0,
      dotLeft: dot?.left ?? 0,
      dotRight: dot?.right ?? 0,
      dotWidth: dot?.width ?? 0,
      barHeight: rect("#bar")?.height ?? 0,
      titleRight: rect(".pico-bar-title")?.right ?? 0,
      cut: text !== null && text.scrollWidth > text.clientWidth,
    };
  });

describe("the phone's bar at 390 px", () => {
  it("puts the dot after the name without moving the name, cuts a long name before the dot, and keeps the height of the bar", async () => {
    await show("Settings", false);
    const before = await measure();
    await show("Settings", true);
    const after = await measure();
    expect(after.nameLeft).toBeCloseTo(before.nameLeft, 0);
    expect(after.barHeight).toBe(before.barHeight);
    expect(after.dotWidth).toBe(8);
    expect(after.dotLeft).toBeGreaterThan(after.nameLeft + after.nameWidth);

    await show("A page with a name far too long to fit in the bar of a phone", true);
    const long = await measure();
    expect(long.cut).toBe(true);
    expect(long.dotWidth).toBe(8);
    expect(long.dotRight).toBeLessThanOrEqual(long.titleRight);
    expect(long.dotLeft).toBeGreaterThanOrEqual(long.nameLeft + long.nameWidth);
    expect(long.barHeight).toBe(before.barHeight);
  });
});
