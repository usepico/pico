import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { a, conversation, inputsOf, open, project, showTree } from "../test/drafts.ts";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import {
  fieldValue,
  newSpace,
  pickSidebar,
  promise,
  sessionRow,
  settled,
} from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { spaceTitled } from "../test/space-title.ts";

const opened = Effect.gen(function* () {
  const { home } = yield* project();
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* showTree(window);
  yield* open(window, a);
  return { home, window, ...conversation(window, a) };
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the message field's lines, views and drags in the desktop window", (it) => {
  it.effect(
    "keeps the views of one session in two Spaces in agreement while each types in turn, with the caret kept in the middle of the text",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* opened;
        const { page } = window;
        const field = page.locator('[data-message-field][aria-label="Message"]:visible');
        const space = (title: string) => promise(() => spaceTitled(page, title).click());
        const caretAfter = (count: number) =>
          promise(async () => {
            await field.click();
            const at = await field.evaluate((element, offset) => {
              const text = element.querySelector("p")?.firstChild as Text;
              const range = document.createRange();
              range.setStart(text, offset);
              range.collapse(true);
              const box = range.getBoundingClientRect();
              const field = element.getBoundingClientRect();
              return { x: box.left - field.left, y: box.top + box.height / 2 - field.top };
            }, count);
            await field.click({ position: at });
            expect(await field.evaluate((element) => element === document.activeElement)).toBe(
              true,
            );
          });
        yield* newSpace(window);
        yield* pickSidebar(window, "Sessions");
        yield* promise(async () => {
          await sessionRow(window, a).click();
          await field.waitFor();
        });
        yield* promise(async () => {
          await field.click();
          await page.keyboard.type("abcdef");
        });
        yield* space("Space 1");
        yield* settled(fieldValue(field), (text) => text === "abcdef");
        yield* Effect.sleep("700 millis");
        yield* caretAfter(3);
        yield* promise(async () => {
          await page.keyboard.type("X");
          await page.keyboard.type("Y");
        });
        yield* settled(fieldValue(field), (text) => text === "abcXYdef");
        yield* space("Space 2");
        yield* settled(fieldValue(field), (text) => text === "abcXYdef");
        yield* Effect.sleep("700 millis");
        yield* promise(async () => {
          await field.click();
          await page.keyboard.type("!");
        });
        yield* space("Space 1");
        yield* settled(fieldValue(field), (text) => text === "abcXYdef!");
        yield* Effect.sleep("700 millis");
        yield* caretAfter(1);
        yield* promise(async () => {
          await page.keyboard.type("1");
          await page.keyboard.press("Enter");
        });
        expect(yield* settled(inputsOf(home.home, a), (sent) => sent.length === 1)).toStrictEqual([
          "a1bcXYdef! +0",
        ]);
        yield* space("Space 2");
        yield* settled(fieldValue(field), (text) => text === "");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps a text put in the field after the Enter of the same task, which the empty draft of the sent message does not replace",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened;
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() =>
          field.evaluate((element) => {
            document.execCommand("insertText", false, "hello");
            element.dispatchEvent(
              new KeyboardEvent("keydown", {
                key: "Enter",
                code: "Enter",
                keyCode: 13,
                bubbles: true,
                cancelable: true,
              }),
            );
            document.execCommand("insertText", false, "x");
          }),
        );
        yield* Effect.sleep("1 second");
        expect(yield* settled(fieldValue(field), (text) => text === "hellox")).toBe("hellox");
        expect(yield* settled(inputsOf(home.home, a), (sent) => sent.length === 1)).toStrictEqual([
          "hello +0",
        ]);
        expect(yield* promise(() => page.locator("[data-message-field]").count())).toBe(1);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "moves nothing when a selection is dragged inside the field, and Escape in a composition is left to the page as for a textarea",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        yield* promise(async () => {
          await field.click();
          await page.keyboard.type("hello world");
        });
        yield* promise(() =>
          field.evaluate((element) => {
            const text = element.querySelector("p")?.firstChild as Text;
            getSelection()?.setBaseAndExtent(text, 6, text, 11);
          }),
        );
        yield* Effect.sleep("300 millis");
        expect(
          yield* promise(() =>
            field.evaluate((element) => {
              const transfer = new DataTransfer();
              let typesDragged: string[] = [];
              const selected = getSelection()?.getRangeAt(0).getBoundingClientRect();
              const over = {
                clientX: (selected?.left ?? 0) + 5,
                clientY: (selected?.top ?? 0) + 5,
              };
              element.dispatchEvent(
                new DragEvent("dragstart", {
                  dataTransfer: transfer,
                  ...over,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              typesDragged = [...transfer.types];
              const box = element.getBoundingClientRect();
              element.dispatchEvent(
                new DragEvent("drop", {
                  dataTransfer: transfer,
                  clientX: box.left + 17,
                  clientY: box.top + 20,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              return {
                text: [...element.querySelectorAll("p")].map((line) => line.textContent).join("\n"),
                types: typesDragged,
              };
            }),
          ),
        ).toStrictEqual({ text: "hello world", types: ["text/plain"] });
        yield* promise(async () => {
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Backspace");
        });
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        const escapes = yield* promise(() =>
          page.evaluate(() => {
            const seen: Array<{ composing: boolean; prevented: boolean }> = [];
            (globalThis as unknown as { escapes: typeof seen }).escapes = seen;
            document.addEventListener("keydown", (event) => {
              if (event.key === "Escape")
                queueMicrotask(() =>
                  seen.push({ composing: event.isComposing, prevented: event.defaultPrevented }),
                );
            });
            return seen.length;
          }),
        );
        expect(escapes).toBe(0);
        yield* promise(async () => {
          await field.click();
          await cdp.send("Input.imeSetComposition", {
            text: "ni",
            selectionStart: 2,
            selectionEnd: 2,
          });
          await page.keyboard.press("Escape");
          await page.keyboard.press("Escape");
        });
        expect(
          yield* promise(() =>
            page.evaluate(() => (globalThis as unknown as { escapes: unknown }).escapes),
          ),
        ).toStrictEqual([
          { composing: true, prevented: false },
          { composing: true, prevented: false },
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "deletes at the edge of a line and across lines with Backspace, Delete and Shift+Backspace as a textarea does, with the caret where it left it, while another view of the session is open",
    () =>
      Effect.gen(function* () {
        const { window } = yield* opened;
        const { page } = window;
        const field = page.locator('[data-message-field][aria-label="Message"]:visible');
        // A second view of the session, in another Space, as the keys of the first one see it.
        yield* newSpace(window);
        yield* pickSidebar(window, "Sessions");
        yield* promise(async () => {
          await sessionRow(window, a).click();
          await field.waitFor();
          await spaceTitled(page, "Space 1").click();
          await field.waitFor();
        });
        const text = "alpha\nbeta\ngamma";
        const blank = "alpha\n\ngamma";
        // What each key left in a textarea at Chromium: the text and the caret as offsets into it.
        const rows: ReadonlyArray<
          readonly [string, readonly [number, number], string, string, number]
        > = [
          [text, [6, 6], "Backspace", "alphabeta\ngamma", 5],
          [text, [6, 6], "Shift+Backspace", "alphabeta\ngamma", 5],
          [blank, [6, 6], "Backspace", "alpha\ngamma", 5],
          [text, [10, 10], "Delete", "alpha\nbetagamma", 10],
          [blank, [6, 6], "Delete", "alpha\ngamma", 6],
          [text, [0, 0], "Backspace", text, 0],
          [text, [16, 16], "Delete", text, 16],
          [text, [3, 8], "Backspace", "alpta\ngamma", 3],
          [text, [8, 3], "Shift+Backspace", "alpta\ngamma", 3],
          [text, [3, 8], "Delete", "alpta\ngamma", 3],
          [text, [8, 8], "Backspace", "alpha\nbta\ngamma", 7],
        ];
        for (const [before, [anchor, focus], key, after, caret] of rows) {
          yield* promise(async () => {
            await field.click();
            await page.keyboard.press("ControlOrMeta+a");
            await page.waitForTimeout(100);
            await page.keyboard.press("Backspace");
            await page.waitForTimeout(100);
            await field.evaluate(
              (element, [lines, from, to]) => {
                const transfer = new DataTransfer();
                transfer.setData("text/plain", lines as string);
                element.dispatchEvent(
                  new ClipboardEvent("paste", {
                    clipboardData: transfer,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
                const paragraphs = [...element.children];
                const point = (offset: number): [Node, number] => {
                  let rest = offset;
                  for (const paragraph of paragraphs) {
                    const length = paragraph.textContent?.length ?? 0;
                    if (rest <= length) return [paragraph.firstChild ?? paragraph, rest];
                    rest -= length + 1;
                  }
                  return [element, element.childNodes.length];
                };
                const [anchorNode, anchorOffset] = point(from as number);
                const [focusNode, focusOffset] = point(to as number);
                getSelection()?.setBaseAndExtent(anchorNode, anchorOffset, focusNode, focusOffset);
              },
              [before, anchor, focus] as const,
            );
            await page.waitForTimeout(100);
            await page.keyboard.press(key);
            await page.waitForTimeout(100);
          });
          const now = yield* promise(() =>
            field.evaluate((element) => {
              const paragraphs = [...element.children];
              const selection = getSelection();
              const range = document.createRange();
              range.setStart(element, 0);
              range.setEnd(selection?.focusNode ?? element, selection?.focusOffset ?? 0);
              const before = paragraphs.findIndex((paragraph) =>
                paragraph.contains(selection?.focusNode ?? null),
              );
              let offset = 0;
              for (const paragraph of paragraphs.slice(0, Math.max(before, 0)))
                offset += (paragraph.textContent?.length ?? 0) + 1;
              const inLine = document.createRange();
              inLine.setStart(paragraphs[Math.max(before, 0)] ?? element, 0);
              inLine.setEnd(selection?.focusNode ?? element, selection?.focusOffset ?? 0);
              return {
                text: paragraphs.map((paragraph) => paragraph.textContent).join("\n"),
                caret: offset + inLine.toString().length,
              };
            }),
          );
          expect([before, anchor, focus, key, now]).toStrictEqual([
            before,
            anchor,
            focus,
            key,
            { text: after, caret },
          ]);
        }
      }).pipe(Effect.scoped),
    180_000,
  );
  it.effect(
    "breaks the line and deletes where the browser's selection is, also when a key comes in the task that set it",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        const typeHello = () =>
          promise(async () => {
            await field.click();
            await page.keyboard.press("ControlOrMeta+a");
            await page.keyboard.press("Backspace");
            await page.keyboard.type("hello world");
          });
        const keyIn = (from: number, to: number, key: string, shiftKey: boolean) =>
          promise(() =>
            field.evaluate(
              (element, [a, b, name, shift]) => {
                const text = element.querySelector("p")?.firstChild as Text;
                getSelection()?.setBaseAndExtent(text, a as number, text, b as number);
                element.dispatchEvent(
                  new KeyboardEvent("keydown", {
                    key: name as string,
                    shiftKey: shift as boolean,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
                return [...element.querySelectorAll("p")]
                  .map((line) => line.textContent)
                  .join("\n");
              },
              [from, to, key, shiftKey] as const,
            ),
          );
        yield* typeHello();
        expect(yield* keyIn(5, 5, "Enter", true)).toBe("hello\n world");
        yield* typeHello();
        expect(yield* keyIn(0, 5, "Enter", true)).toBe("\n world");
        yield* typeHello();
        expect(yield* keyIn(0, 5, "Backspace", false)).toBe(" world");
        yield* typeHello();
        yield* promise(async () => {
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type("x");
          await page.keyboard.press("Home");
          await page.keyboard.press("Shift+Enter");
        });
        expect(yield* promise(() => field.evaluate((e) => e.textContent))).toBe("hello worldx");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends the text an input put in the field in the same task as the Enter that follows it",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened;
        const { page } = window;
        const sentCount = (count: number) =>
          settled(inputsOf(home.home, a), (messages) => messages.length === count);
        const insertThenEnter = (text: string) =>
          promise(() =>
            field.evaluate((element, inserted) => {
              element.focus();
              document.execCommand("insertText", false, inserted);
              element.dispatchEvent(
                new KeyboardEvent("keydown", {
                  key: "Enter",
                  code: "Enter",
                  keyCode: 13,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            }, text),
          );
        yield* promise(async () => {
          await field.click();
          await page.keyboard.insertText("prefix");
        });
        yield* Effect.sleep("300 millis");
        yield* insertThenEnter("-suffix");
        expect(yield* sentCount(1)).toStrictEqual(["prefix-suffix +0"]);
        expect(yield* settled(fieldValue(field), (text) => text === "")).toBe("");
        yield* insertThenEnter("again");
        expect(yield* sentCount(2)).toStrictEqual(["prefix-suffix +0", "again +0"]);
        expect(yield* settled(fieldValue(field), (text) => text === "")).toBe("");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "moves the caret of a field with the keys, as a textarea does, after the other view of the session changed the draft",
    () =>
      Effect.gen(function* () {
        const { window } = yield* opened;
        const { page } = window;
        const field = page.locator('[data-message-field][aria-label="Message"]:visible');
        const space = (title: string) => promise(() => spaceTitled(page, title).click());
        yield* newSpace(window);
        yield* pickSidebar(window, "Sessions");
        yield* promise(async () => {
          await sessionRow(window, a).click();
          await field.waitFor();
          await field.click();
          await page.keyboard.insertText("abcdef");
        });
        yield* space("Space 1");
        yield* settled(fieldValue(field), (text) => text === "abcdef");
        yield* Effect.sleep("800 millis");
        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("Home");
          for (let i = 0; i < 3; i++) await page.keyboard.press("ArrowRight");
          await page.keyboard.insertText("X");
        });
        expect(yield* settled(fieldValue(field), (text) => text === "abcXdef")).toBe("abcXdef");
        yield* space("Space 2");
        yield* settled(fieldValue(field), (text) => text === "abcXdef");
        yield* Effect.sleep("800 millis");
        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("Home");
          await page.keyboard.press("ArrowRight");
          await page.keyboard.insertText("Y");
        });
        expect(yield* settled(fieldValue(field), (text) => text === "aYbcXdef")).toBe("aYbcXdef");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "puts the caret of a tap inside a word at its start in the first fifth of the word and else at its end, as a textarea does on iOS",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        yield* promise(async () => {
          await field.click();
          await page.keyboard.insertText("mountain");
        });
        yield* Effect.sleep("300 millis");
        const tapAt = (offset: number) =>
          promise(() =>
            field.evaluate((element, where) => {
              const text = element.querySelector("p")?.firstChild as Text;
              const range = document.createRange();
              range.setStart(text, where);
              range.collapse(true);
              const box = range.getBoundingClientRect();
              // iOS has put the caret at the end of the word.
              getSelection()?.collapse(text, text.length);
              element.dispatchEvent(new Event("touchstart", { bubbles: true }));
              element.dispatchEvent(
                new MouseEvent("mousedown", {
                  bubbles: true,
                  cancelable: true,
                  detail: 1,
                  clientX: box.left,
                  clientY: box.top + box.height / 2,
                }),
              );
            }, offset),
          );
        yield* tapAt(1);
        yield* promise(() => page.keyboard.insertText("X"));
        expect(yield* settled(fieldValue(field), (value) => value.includes("X"))).toBe("Xmountain");
        yield* tapAt(4);
        yield* promise(() => page.keyboard.insertText("Y"));
        expect(yield* settled(fieldValue(field), (value) => value.includes("Y"))).toBe(
          "XmountainY",
        );
      }).pipe(Effect.scoped),
    180_000,
  );
});
