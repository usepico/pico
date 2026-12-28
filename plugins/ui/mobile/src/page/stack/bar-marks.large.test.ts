import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { type Browser, type Page, webkit } from "playwright";
import { fileURLToPath } from "node:url";
import { inflateSync } from "node:zlib";
import { styles } from "../../shell.ts";

const pixel = (png: Buffer) => {
  const parts: Buffer[] = [];
  for (let at = 8; at < png.length;) {
    const size = png.readUInt32BE(at);
    if (png.toString("latin1", at + 4, at + 8) === "IDAT")
      parts.push(png.subarray(at + 8, at + 8 + size));
    at += 12 + size;
  }
  return [...inflateSync(Buffer.concat(parts)).subarray(1, 4)];
};

let browser: Browser;
let page: Page;

beforeAll(async () => {
  const bar = fileURLToPath(new URL("./bar.ts", import.meta.url));
  const built = await Bun.build({
    entrypoints: ["/entry.ts"],
    files: {
      "/entry.ts": `import { makeBar } from ${JSON.stringify(bar)};
const bar = makeBar(document.getElementById("bar")!, { back() {}, menu() {}, pair() {} });
Object.assign(window, { showBar: (title, unsaved) => bar.show([{}, {}], title, unsaved) });`,
    },
    target: "browser",
  });
  const script = await built.outputs[0]?.text();
  browser = await webkit.launch();
  page = await browser.newPage({ viewport: { width: 390, height: 600 } });
  await page.setContent(`<style>${styles}</style><header id="bar"></header>`);
  await page.addScriptTag({ content: script ?? "" });
}, 120_000);
afterAll(() => browser.close());

const show = (title: string, unsaved: boolean) =>
  page.evaluate(
    ([name, marked]) =>
      (window as unknown as { showBar: (title: string, unsaved: boolean) => void }).showBar(
        name as string,
        marked as boolean,
      ),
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

    const text = await page.evaluate(() => {
      const name = document.querySelector(".pico-bar-name");
      return name === null ? "" : getComputedStyle(name).color;
    });
    const at = await page.evaluate(() => {
      const box = document.querySelector(".pico-bar-dot")?.getBoundingClientRect();
      return {
        x: Math.floor((box?.left ?? 0) + (box?.width ?? 0) / 2),
        y: Math.floor((box?.top ?? 0) + (box?.height ?? 0) / 2),
      };
    });
    const [r, g, b] = pixel(await page.screenshot({ clip: { ...at, width: 1, height: 1 } }));
    expect(`rgb(${r}, ${g}, ${b})`).toBe(text);

    await show("A page with a name far too long to fit in the bar of a phone", true);
    const long = await measure();
    expect(long.cut).toBe(true);
    expect(long.dotWidth).toBe(8);
    expect(long.dotRight).toBeLessThanOrEqual(long.titleRight);
    expect(long.dotLeft).toBeGreaterThanOrEqual(long.nameLeft + long.nameWidth);
    expect(long.barHeight).toBe(before.barHeight);
  });
});
