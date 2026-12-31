// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { Theme } from "@usepico/ui/client";
import { tempDir } from "@usepico/kernel/testing";
import type { Locator } from "playwright";
import { BuiltApp, shownOnLinux, type Window } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

// How getComputedStyle answers a color given as #rrggbb.
const rgbOf = (hex: string) =>
  `rgb(${[1, 3, 5].map((at) => Number.parseInt(hex.slice(at, at + 2), 16)).join(", ")})`;

const syntaxColors = (scheme: "light" | "dark") =>
  Object.fromEntries(
    (["keyword", "string", "comment", "function", "number"] as const).map((name) => [
      name,
      rgbOf(Theme.defaults[`syntax-${name}`]?.[scheme] ?? ""),
    ]),
  );

const harbor = 'const dock = "north"; // berth\n';
const crlf = 'const a = 1;\r\n\tconst b = "😀";\r\nlet c';
const long = Array.from({ length: 400 }, (_, at) => `export const line${at + 1} = ${at + 1};`).join(
  "\n",
);

// Playwright emulates a light appearance until told not to, which would hide the system's.
const appearance = ({ app, page }: Window, scheme: "light" | "dark") =>
  promise(async () => {
    await page.emulateMedia({ colorScheme: null });
    await app.evaluate(({ nativeTheme }, source) => {
      nativeTheme.themeSource = source;
    }, scheme);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the colors of the text view of pico/files-ui in the desktop window", (it) => {
  it.effect(
    "colors code in the text view in the theme's colors, light and dark, leaves other files plain, keeps the text, its lines and the marked lines, and follows a change on disk",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const files: Record<string, string> = {
          "harbor.ts": harbor,
          "SHOUT.TS": harbor,
          "crlf.ts": crlf,
          "crlf.txt": crlf,
          "notes.txt": harbor,
          NOEXT: harbor,
          "odd.zzz": harbor,
          "long.ts": long,
          "page.md": "# Title\n\n```ts\nconst a = 1;\n```\n",
          "page.html": "<p class='a'>hi</p>\n",
          "page.svg": '<svg xmlns="http://www.w3.org/2000/svg"><rect width="1"/></svg>\n',
        };
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          for (const [name, text] of Object.entries(files))
            await writeFile(`${data}/${name}`, text);
        });
        const names = Object.keys(files);
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            ...names.map((name) => ({ label: name, path: `${data}/${name}` })),
            { label: "Lines", path: `${data}/long.ts`, line: { from: 120, to: 130 } },
          ]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (label: string, ready = true) =>
          Effect.gen(function* () {
            yield* promise(() => demo.click());
            yield* promise(() => page.getByRole("button", { name: label, exact: true }).click());
            const body = page.locator(
              `[role=region][tabindex="0"][aria-label="${label === "Lines" ? "long.ts" : label}"]`,
            );
            if (ready) yield* promise(() => body.locator("pre:not([aria-hidden])").waitFor());
            return body;
          });
        const code = (body: Locator) => body.locator("pre:not([aria-hidden])");
        const coloredIn = (body: Locator) => promise(() => code(body).locator("span span").count());
        const colorOf = (body: Locator, text: string) =>
          promise(() =>
            code(body)
              .locator("span span", { hasText: text })
              .first()
              .evaluate((each) => getComputedStyle(each).color),
          );

        const harborBody = yield* open("harbor.ts");
        yield* settled(coloredIn(harborBody), (count) => count > 0);
        const expectColors = (scheme: "light" | "dark") =>
          Effect.gen(function* () {
            const want = syntaxColors(scheme);
            yield* settled(colorOf(harborBody, "const"), (color) => color === want["keyword"]);
            expect(yield* colorOf(harborBody, '"north"')).toBe(want["string"]);
            expect(yield* colorOf(harborBody, "// berth")).toBe(want["comment"]);
          });
        yield* appearance(window, "light");
        yield* expectColors("light");
        yield* appearance(window, "dark");
        yield* expectColors("dark");
        expect(yield* promise(() => code(harborBody).evaluate((each) => each.textContent))).toBe(
          harbor,
        );

        const upper = yield* open("SHOUT.TS");
        yield* settled(coloredIn(upper), (count) => count > 0);

        for (const plain of ["notes.txt", "NOEXT", "odd.zzz"]) {
          const body = yield* open(plain);
          yield* Effect.sleep("500 millis");
          expect(yield* coloredIn(body)).toBe(0);
          expect(yield* promise(() => code(body).evaluate((each) => each.textContent))).toBe(
            harbor,
          );
          expect(yield* promise(() => code(body).evaluate((each) => each.children.length))).toBe(0);
        }

        const selected = (body: Locator) =>
          promise(() =>
            code(body).evaluate((each) => {
              const range = document.createRange();
              range.selectNodeContents(each);
              const selection = getSelection();
              selection?.removeAllRanges();
              selection?.addRange(range);
              return {
                text: each.textContent,
                selection: selection?.toString(),
                gutter: each.previousElementSibling?.textContent,
              };
            }),
          );
        const coloredCrlf = yield* open("crlf.ts");
        yield* settled(coloredIn(coloredCrlf), (count) => count > 0);
        const withColors = yield* selected(coloredCrlf);
        const without = yield* selected(yield* open("crlf.txt"));
        expect(withColors.text).toBe(crlf);
        expect(withColors).toStrictEqual(without);
        expect(withColors.gutter).toBe("1\n2\n3");

        for (const source of ["page.md", "page.html", "page.svg"]) {
          yield* open(source, false);
          yield* promise(() =>
            page
              .getByRole("radiogroup", { name: "Shown by" })
              .getByRole("radio", {
                name: source === "page.svg" ? "pico/files-ui · text" : "pico/files-ui",
              })
              .click(),
          );
          const sourceBody = page.locator(`[role=region][tabindex="0"][aria-label="${source}"]`);
          yield* settled(coloredIn(sourceBody), (count) => count > 0);
          // A heading, a tag and an attribute outside any fence have colors of their own.
          const want = syntaxColors("dark");
          if (source === "page.md")
            expect(yield* colorOf(sourceBody, "# Title")).toBe(want["function"]);
          else {
            expect(yield* colorOf(sourceBody, source === "page.html" ? "class" : "width")).toBe(
              want["number"],
            );
            expect(yield* colorOf(sourceBody, source === "page.html" ? "p" : "rect")).toBe(
              want["function"],
            );
          }
        }

        const marked = yield* open("Lines");
        const mark = page.locator("[data-lines]");
        yield* promise(() => mark.waitFor());
        const place = () =>
          promise(() =>
            mark.evaluate((each) => {
              const pane = each.closest("[role=region]") as HTMLElement;
              const box = each.getBoundingClientRect();
              return {
                top: box.top,
                height: box.height,
                scrolled: pane.scrollTop,
                middle:
                  Math.abs(
                    box.top +
                      box.height / 2 -
                      (pane.getBoundingClientRect().top + pane.clientHeight / 2),
                  ) < 20,
              };
            }),
          );
        const before = yield* settled(place(), ({ middle }) => middle);
        yield* settled(coloredIn(marked), (count) => count > 0);
        expect(yield* place()).toStrictEqual(before);
        expect(
          yield* promise(() =>
            code(marked).locator(":scope > span").last().locator("span").count(),
          ),
        ).toBe(0);

        const body = marked;
        yield* settled(coloredIn(body), (count) => count > 0);
        yield* promise(() =>
          body.evaluate((each) => {
            each.scrollTop = 2000;
          }),
        );
        yield* Effect.sleep("500 millis");
        yield* Effect.promise(() => appendFile(`${data}/long.ts`, "\nexport const added = 1;"));
        yield* settled(
          promise(() => code(body).evaluate((each) => each.textContent?.endsWith("added = 1;"))),
          Boolean,
        );
        const after = yield* promise(() => body.evaluate((each) => each.scrollTop));
        expect(after).toBe(2000);
        yield* promise(() =>
          body.evaluate((each) => {
            each.scrollTop = each.scrollHeight;
          }),
        );
        yield* settled(
          promise(() =>
            code(body)
              .locator("span span", { hasText: "export" })
              .last()
              .evaluate((each) => getComputedStyle(each).color),
          ),
          (color) => color === syntaxColors("dark")["keyword"],
        );
      }).pipe(Effect.scoped),
    240_000,
  );
  it.effect(
    "keeps a selection and the text while chunks are colored and released, colors what comes into view during a slow scroll, holds spans only near the view, and shows no plain text when a file opens or changes",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const big = Array.from(
          { length: 5000 },
          (_, at) => `export const line${at + 1} = ${at + 1};`,
        );
        big.fill("", 1000, 3300);
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/big.ts`, big.join("\n"));
          await writeFile(`${data}/other.ts`, big.slice(0, 400).join("\n"));
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            { label: "Big", path: `${data}/big.ts` },
            { label: "Other", path: `${data}/other.ts` },
            { label: "Marked", path: `${data}/big.ts`, line: { from: 3400, to: 3404 } },
          ]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = (label: string, file: string) =>
          Effect.gen(function* () {
            yield* promise(() => demo.click());
            yield* promise(() => page.getByRole("button", { name: label, exact: true }).click());
            const body = page.locator(
              `[role=region][tabindex="0"][aria-label="${file}"] >> visible=true`,
            );
            yield* promise(() => body.locator("pre:not([aria-hidden])").waitFor());
            return body;
          });
        const scrollTo = (body: Locator, line: number) =>
          promise(() =>
            body.evaluate((each, at) => {
              each.scrollTop = at;
            }, line * 20),
          );
        // The chunks whose lines are in the view, and how many of them have spans.
        const view = (body: Locator) =>
          promise(() =>
            body.evaluate((each) => {
              const box = each.getBoundingClientRect();
              const chunks = [...each.querySelectorAll("pre:not([aria-hidden]) > span")];
              const seen = chunks.filter((chunk) => {
                const rect = chunk.getBoundingClientRect();
                return rect.bottom > box.top && rect.top < box.bottom;
              });
              return {
                seen: seen.length,
                plainSeen: seen.filter((chunk) => chunk.childElementCount === 0).length,
                colored: chunks.filter((chunk) => chunk.childElementCount > 0).length,
                spans: each.querySelectorAll("pre:not([aria-hidden]) span span").length,
              };
            }),
          );
        const selectedText = () =>
          promise(() => page.evaluate(() => getSelection()?.toString() ?? ""));

        yield* promise(() =>
          page.evaluate(() => {
            const frames = { shown: 0, plain: 0, stop: false };
            (window as unknown as { opened: typeof frames }).opened = frames;
            // Samples after the frame is drawn, which is after the callbacks of the frame ran.
            const afterFrame = (run: () => void) =>
              requestAnimationFrame(() => {
                const channel = new MessageChannel();
                channel.port1.onmessage = run;
                channel.port2.postMessage(0);
              });
            const tick = () => {
              const pre = document.querySelector(
                "[role=region][aria-label='big.ts'] pre:not([aria-hidden])",
              );
              if ((pre?.textContent?.length ?? 0) > 0) {
                frames.shown++;
                if (pre?.querySelector("span span") === null) frames.plain++;
              }
              if (!frames.stop) afterFrame(tick);
            };
            afterFrame(tick);
          }),
        );
        const body = yield* open("Big", "big.ts");
        const full = big.join("\n");
        const lineText = (at: number) => big[at - 1] as string;

        // No frame at the open shows plain text.
        yield* Effect.sleep("300 millis");
        const opened = yield* promise(() =>
          page.evaluate(() => {
            const frames = (
              window as unknown as { opened: { shown: number; plain: number; stop: boolean } }
            ).opened;
            frames.stop = true;
            return frames;
          }),
        );
        expect(opened.shown).toBeGreaterThan(5);
        expect(opened.plain).toBe(0);

        // A selection made in a chunk that is later colored, released, and colored again stays and copies the same.
        yield* promise(() =>
          body.evaluate((each) => {
            const text = each.querySelector("pre:not([aria-hidden])") as HTMLElement;
            const chunk = text.lastElementChild as HTMLElement;
            const node = chunk.firstChild as Text;
            const from = node.data.indexOf("line4990");
            const range = document.createRange();
            range.setStart(node, from);
            range.setEnd(node, from + 60);
            getSelection()?.removeAllRanges();
            getSelection()?.addRange(range);
          }),
        );
        const chosen = yield* selectedText();
        expect(chosen.startsWith("line4990 = 4990;")).toBe(true);
        for (const line of [4990, 0, 4990, 0]) {
          yield* scrollTo(body, line);
          yield* Effect.sleep("300 millis");
          expect(yield* selectedText()).toBe(chosen);
        }

        // Select all, scroll to the end and copy.
        yield* promise(() => body.click());
        yield* promise(() => page.keyboard.press("ControlOrMeta+A"));
        yield* scrollTo(body, 4990);
        yield* Effect.sleep("300 millis");
        expect(yield* selectedText()).toContain(lineText(4999));
        yield* scrollTo(body, 0);
        yield* promise(() => page.evaluate(() => getSelection()?.removeAllRanges()));

        // A drag still going when chunks are colored and released keeps its start.
        const dragged = yield* promise(async () => {
          const box = await body.locator("pre:not([aria-hidden])").boundingBox();
          if (box === null) return undefined;
          const at = (row: number) => ({ x: box.x + 40, y: box.y + 2 + row * 20 + 10 });
          await page.mouse.move(at(2).x, at(2).y);
          await page.mouse.down();
          await page.mouse.move(at(12).x, at(12).y, { steps: 5 });
          const first = await page.evaluate(() => getSelection()?.toString());
          const edge = await body.boundingBox();
          await page.mouse.move(at(12).x, (edge?.y ?? 0) + (edge?.height ?? 0) + 60, { steps: 4 });
          await page.waitForTimeout(400);
          const past = await page.evaluate(() => getSelection()?.toString());
          await page.mouse.move(at(12).x, at(12).y, { steps: 4 });
          await body.evaluate((each) => {
            each.scrollTop = 20 * 2000;
          });
          await page.waitForTimeout(300);
          await body.evaluate((each) => {
            each.scrollTop = 0;
          });
          await page.waitForTimeout(300);
          await page.mouse.move(at(12).x, at(12).y, { steps: 2 });
          await page.mouse.up();
          return { first, past, last: await page.evaluate(() => getSelection()?.toString()) };
        });
        expect(dragged?.first).toContain(lineText(4));
        expect(dragged?.past?.length).toBeGreaterThan(0);
        expect(dragged?.last).toContain(lineText(4));

        // Reading speed, 20 lines a second, with no pause: every chunk in view and half a screen below has its spans at each frame.
        yield* scrollTo(body, 0);
        const slow = yield* promise(() =>
          body.evaluate(async (each) => {
            const plain: Array<number> = [];
            for (let step = 0; step < 60; step++) {
              each.scrollTop += 20;
              const until = performance.now() + 50;
              while (performance.now() < until)
                await new Promise((resolve) => requestAnimationFrame(resolve));
              await new Promise((resolve) => requestAnimationFrame(resolve));
              const box = each.getBoundingClientRect();
              const seen = [...each.querySelectorAll("pre:not([aria-hidden]) > span")].filter(
                (chunk) => {
                  const rect = chunk.getBoundingClientRect();
                  return rect.bottom > box.top && rect.top < box.bottom + box.height / 2;
                },
              );
              plain.push(seen.filter((chunk) => chunk.childElementCount === 0).length);
            }
            return plain;
          }),
        );
        expect(slow.filter((count) => count > 0)).toStrictEqual([]);

        // A run of line ends over several chunks is kept whole when its chunks are colored.
        yield* scrollTo(body, 2100);
        yield* Effect.sleep("300 millis");
        expect(
          yield* promise(() =>
            body.locator("pre:not([aria-hidden])").evaluate((each) => each.textContent),
          ),
        ).toBe(full);

        // After a read to the end, spans are held near the view only.
        for (let line = 0; line <= 4990; line += 500) yield* scrollTo(body, line);
        yield* Effect.sleep("300 millis");
        const end = yield* view(body);
        expect(end.plainSeen).toBe(0);
        expect(end.colored).toBeLessThanOrEqual(8);
        expect(end.spans).toBeLessThan(2000);
        expect(
          yield* promise(() =>
            body.locator("pre:not([aria-hidden])").evaluate((each) => each.textContent),
          ),
        ).toBe(full);
        yield* scrollTo(body, 0);
        yield* Effect.sleep("300 millis");

        // A change on disk shows no frame with plain text in view and keeps the scroll place.
        yield* scrollTo(body, 1500);
        yield* Effect.sleep("300 millis");
        yield* promise(() =>
          page.evaluate(() => {
            const frames = { plain: 0, total: 0, stop: false };
            (window as unknown as { frames: typeof frames }).frames = frames;
            // Samples after the frame is drawn, which is after the callbacks of the frame ran.
            const afterFrame = (run: () => void) =>
              requestAnimationFrame(() => {
                const channel = new MessageChannel();
                channel.port1.onmessage = run;
                channel.port2.postMessage(0);
              });
            const tick = () => {
              const pane = document.querySelector(
                "[role=region][tabindex='0'][aria-label='big.ts']",
              ) as HTMLElement;
              const box = pane.getBoundingClientRect();
              const seen = [...pane.querySelectorAll("pre:not([aria-hidden]) > span")].filter(
                (chunk) => {
                  const rect = chunk.getBoundingClientRect();
                  return rect.bottom > box.top && rect.top < box.bottom;
                },
              );
              frames.total++;
              if (seen.some((chunk) => chunk.childElementCount === 0)) frames.plain++;
              if (!frames.stop) afterFrame(tick);
            };
            afterFrame(tick);
          }),
        );
        for (let n = 0; n < 3; n++) {
          yield* Effect.promise(() =>
            appendFile(`${data}/big.ts`, `\nexport const added${n} = ${n};`),
          );
          yield* settled(
            promise(() =>
              body
                .locator("pre:not([aria-hidden])")
                .evaluate((each, n) => each.textContent?.endsWith(`added${n} = ${n};`), n),
            ),
            Boolean,
          );
        }
        yield* Effect.sleep("300 millis");
        const frames = yield* promise(() =>
          page.evaluate(() => {
            const seen = (
              window as unknown as { frames: { plain: number; total: number; stop: boolean } }
            ).frames;
            seen.stop = true;
            return seen;
          }),
        );
        expect(frames.total).toBeGreaterThan(20);
        expect(frames.plain).toBe(0);
        expect(yield* promise(() => body.evaluate((each) => each.scrollTop))).toBe(1500 * 20);

        // The marked lines are where their text is, with colored chunks above, and again after a scroll away and back.
        yield* promise(() =>
          page.evaluate(() => {
            const frames = { seen: 0, plain: 0, stop: false };
            (window as unknown as { linked: typeof frames }).linked = frames;
            // Samples after the frame is drawn, which is after the callbacks of the frame ran.
            const afterFrame = (run: () => void) =>
              requestAnimationFrame(() => {
                const channel = new MessageChannel();
                channel.port1.onmessage = run;
                channel.port2.postMessage(0);
              });
            const tick = () => {
              const region = document.querySelector("[data-lines]")?.closest("[role=region]");
              const chunk = [
                ...(region?.querySelectorAll("pre:not([aria-hidden]) > span") ?? []),
              ].find((each) => each.textContent?.includes("line3400 ="));
              const box = region?.getBoundingClientRect();
              const rect = chunk?.getBoundingClientRect();
              if (
                box !== undefined &&
                rect !== undefined &&
                rect.bottom > box.top &&
                rect.top < box.bottom
              ) {
                frames.seen++;
                if (chunk?.childElementCount === 0) frames.plain++;
              }
              if (!frames.stop) afterFrame(tick);
            };
            afterFrame(tick);
          }),
        );
        const marked = yield* open("Marked", "big.ts");
        const mark = page.locator("[data-lines='3400-3404']");
        yield* promise(() => mark.waitFor());
        yield* Effect.sleep("300 millis");
        const linked = yield* promise(() =>
          page.evaluate(() => {
            const seen = (
              window as unknown as { linked: { seen: number; plain: number; stop: boolean } }
            ).linked;
            seen.stop = true;
            return seen;
          }),
        );
        // The frames that show the marked lines are never plain.
        expect(linked.seen).toBeGreaterThan(0);
        expect(linked.plain).toBe(0);
        const aligned = () =>
          promise(() =>
            marked.evaluate((each) => {
              const text = each.querySelector("pre:not([aria-hidden])") as HTMLElement;
              const walker = document.createTreeWalker(text, NodeFilter.SHOW_TEXT);
              const all = text.textContent ?? "";
              const from = all.indexOf("export const line3400 =");
              const to = all.indexOf("export const line3405 =");
              let at = 0;
              const range = document.createRange();
              for (let node = walker.nextNode(); node !== null; node = walker.nextNode()) {
                const length = (node as Text).length;
                if (from >= at && from <= at + length) range.setStart(node, from - at);
                if (to >= at && to <= at + length) range.setEnd(node, to - at);
                at += length;
              }
              const rows = range.getBoundingClientRect();
              const markBox = (
                each.querySelector("[data-lines]") as HTMLElement
              ).getBoundingClientRect();
              return { top: markBox.top - rows.top, height: markBox.height - rows.height };
            }),
          );
        const near = (value: { top: number; height: number }) =>
          Math.abs(value.top) <= 3 && Math.abs(value.height) <= 3;
        expect(near(yield* aligned())).toBe(true);
        yield* scrollTo(marked, 0);
        yield* Effect.sleep("300 millis");
        yield* scrollTo(marked, 3390);
        yield* Effect.sleep("300 millis");
        expect(near(yield* aligned())).toBe(true);
        // Closing the tab while chunks are still being colored leaves no error behind.
        yield* scrollTo(marked, 4000);
        yield* closeTab(window, marked);
      }).pipe(Effect.scoped),
    240_000,
  );
});
