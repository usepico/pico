import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { a, conversation, inputsOf, open, project, showTree } from "../test/drafts.ts";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { fieldValue, promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";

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
})("the message field in the desktop window", (it) => {
  it.effect(
    "takes real key presses as a textarea did: Enter sends the text as typed, Shift+Enter breaks the line, a held Enter sends once, and nothing sent is brought back by undo",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* Effect.gen(function* () {
          const { home } = yield* project();
          const window = yield* openApp(yield* BuiltApp, {
            userData: yield* tempDir,
            args: ["--home", home.home],
            env: envWith(yield* tempDir),
          });
          yield* showTree(window);
          return { home, window };
        });
        const { page } = window;
        const problems: Array<string> = [];
        page.on("console", (message) => {
          if (message.type() === "error" || message.type() === "warning")
            problems.push(message.text());
        });
        const { field } = conversation(window, a);
        yield* open(window, a);
        const sent = () => inputsOf(home.home, a);
        const sentCount = (count: number) =>
          settled(sent(), (messages) => messages.length === count);

        yield* promise(async () => {
          await field.click();
          await page.keyboard.type("hello");
          await page.keyboard.press("Enter");
        });
        expect(yield* sentCount(1)).toStrictEqual(["hello +0"]);
        expect(yield* settled(fieldValue(field), (text) => text === "")).toBe("");

        yield* promise(async () => {
          await page.keyboard.type("a");
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type("b");
          await page.keyboard.press("Enter");
        });
        expect(yield* sentCount(2)).toStrictEqual(["hello +0", "a\nb +0"]);

        yield* promise(async () => {
          await page.keyboard.press("Enter");
          await page.keyboard.type("   ");
          await page.keyboard.press("Enter");
        });
        yield* Effect.sleep("500 millis");
        expect(yield* sent()).toHaveLength(2);

        yield* promise(async () => {
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Backspace");
          await page.keyboard.type("held");
          for (let each = 0; each < 5; each++) await page.keyboard.down("Enter");
          await page.keyboard.up("Enter");
        });
        expect(yield* sentCount(3)).toStrictEqual(["hello +0", "a\nb +0", "held +0"]);
        yield* Effect.sleep("500 millis");
        expect(yield* sent()).toHaveLength(3);

        const exact = "  # x **bold** <b>not bold</b> /Users/me/x  ";
        yield* promise(async () => {
          await page.keyboard.type(exact);
          await page.keyboard.insertText("\u{1F600}");
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type("end  ");
        });
        expect(yield* fieldValue(field)).toBe(`${exact}\u{1F600}\n\nend  `);
        expect(
          yield* promise(() =>
            field.evaluate((element) => element.querySelector("b, strong, h1") === null),
          ),
        ).toBe(true);
        yield* promise(() => page.keyboard.press("Enter"));
        expect((yield* sentCount(4)).at(-1)).toBe(`${exact}\u{1F600}\n\nend   +0`);

        yield* promise(async () => {
          await page.keyboard.press("ControlOrMeta+z");
        });
        expect(yield* fieldValue(field)).toBe("");

        yield* promise(() => page.keyboard.type("one"));
        yield* Effect.sleep("700 millis");
        yield* promise(async () => {
          await page.keyboard.type(" two");
          await page.keyboard.press("ControlOrMeta+z");
        });
        expect(yield* fieldValue(field)).toBe("one");
        yield* promise(() => page.keyboard.press("ControlOrMeta+Shift+z"));
        expect(yield* fieldValue(field)).toBe("one two");
        yield* promise(async () => {
          await page.keyboard.press("Home");
          await page.keyboard.type("X");
          await page.keyboard.press("End");
        });
        expect(yield* fieldValue(field)).toBe("Xone two");
        yield* promise(() => page.keyboard.press("Enter"));
        yield* sentCount(5);
        yield* promise(() => page.keyboard.press("ControlOrMeta+z"));
        expect(yield* fieldValue(field)).toBe("");

        const style = yield* promise(() =>
          field.evaluate((element) => {
            const computed = getComputedStyle(element);
            return {
              whiteSpace: computed.whiteSpace,
              multiline: element.getAttribute("aria-multiline"),
              placeholder: element.getAttribute("aria-placeholder"),
              editable: (element as HTMLElement).isContentEditable,
              autofocus: document.querySelectorAll("[data-autofocus]").length,
            };
          }),
        );
        expect(style).toStrictEqual({
          whiteSpace: "pre-wrap",
          multiline: "true",
          placeholder: "Message pico",
          editable: true,
          autofocus: 1,
        });
        expect(
          problems.filter((each) => /Content Security Policy|style/iu.test(each)),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "composes text through an input method at the end, in the middle, as the first text and in a second line, and Enter that confirms a composition sends nothing",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened;
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        const compose = (text: string) =>
          promise(() =>
            cdp.send("Input.imeSetComposition", {
              text,
              selectionStart: text.length,
              selectionEnd: text.length,
            }),
          );
        const commit = (text: string) => promise(() => cdp.send("Input.insertText", { text }));
        const confirmWithEnter = (text: string) =>
          promise(async () => {
            await cdp.send("Input.dispatchKeyEvent", {
              type: "rawKeyDown",
              key: "Enter",
              code: "Enter",
              windowsVirtualKeyCode: 229,
            });
            await cdp.send("Input.insertText", { text });
            await cdp.send("Input.dispatchKeyEvent", {
              type: "keyUp",
              key: "Enter",
              code: "Enter",
              windowsVirtualKeyCode: 13,
            });
          });
        const value = (expected: string) => settled(fieldValue(field), (text) => text === expected);

        yield* promise(() => field.click());
        yield* compose("ni");
        expect(yield* value("ni")).toBe("ni");
        yield* commit("\u4f60");
        expect(yield* value("\u4f60")).toBe("\u4f60");

        yield* compose("hao");
        yield* confirmWithEnter("\u597d");
        expect(yield* value("\u4f60\u597d")).toBe("\u4f60\u597d");

        yield* promise(async () => {
          await page.keyboard.press("Home");
          await page.keyboard.press("ArrowRight");
        });
        yield* compose("shi");
        yield* commit("\u4e16");
        expect(yield* value("\u4f60\u4e16\u597d")).toBe("\u4f60\u4e16\u597d");
        yield* promise(async () => {
          await page.keyboard.press("End");
          await page.keyboard.press("Shift+Enter");
        });
        yield* compose("jie");
        yield* commit("\u754c");
        expect(yield* value("\u4f60\u4e16\u597d\n\u754c")).toBe("\u4f60\u4e16\u597d\n\u754c");
        yield* Effect.sleep("500 millis");
        expect(yield* inputsOf(home.home, a)).toStrictEqual([]);

        yield* promise(() => page.keyboard.press("Enter"));
        expect(
          yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1),
        ).toStrictEqual(["\u4f60\u4e16\u597d\n\u754c +0"]);
        expect(yield* value("")).toBe("");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "leaves a paste during a composition to the browser, so that the composed text stays whole",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() => field.click());
        yield* promise(() =>
          cdp.send("Input.imeSetComposition", { text: "ni", selectionStart: 2, selectionEnd: 2 }),
        );
        const notPrevented = yield* promise(() =>
          field.evaluate((element) => {
            const transfer = new DataTransfer();
            transfer.setData("text/plain", "X");
            return element.dispatchEvent(
              new ClipboardEvent("paste", {
                clipboardData: transfer,
                bubbles: true,
                cancelable: true,
              }),
            );
          }),
        );
        expect(notPrevented).toBe(true);
        yield* promise(() => cdp.send("Input.insertText", { text: "\u4f60" }));
        yield* Effect.sleep("300 millis");
        expect(yield* settled(fieldValue(field), (text) => text === "\u4f60")).toBe("\u4f60");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes pasted text as plain text with its line breaks, leaves a dropped text alone, copies and cuts it so, attaches pasted image files with their text, and handles 5000 lines",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        const png = Buffer.from(yield* drawn(quarters(64, 40))).toString("base64");
        const clipboard = (init: {
          readonly plain?: string;
          readonly html?: string;
          readonly file?: boolean;
        }) =>
          promise(() =>
            field.evaluate(
              (element, { plain, html, file, data }) => {
                const transfer = new DataTransfer();
                if (plain !== undefined) transfer.setData("text/plain", plain);
                if (html !== undefined) transfer.setData("text/html", html);
                if (file === true) {
                  const bytes = Uint8Array.from(atob(data), (c) => c.charCodeAt(0));
                  transfer.items.add(new File([bytes], "x.png", { type: "image/png" }));
                }
                element.dispatchEvent(
                  new ClipboardEvent("paste", {
                    clipboardData: transfer,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
              },
              { ...init, data: png },
            ),
          );
        const dropText = (plain: string, html: string) =>
          promise(() =>
            field.evaluate(
              (element, { plain, html }) => {
                const box = element.getBoundingClientRect();
                const transfer = new DataTransfer();
                transfer.setData("text/plain", plain);
                transfer.setData("text/html", html);
                element.dispatchEvent(
                  new DragEvent("drop", {
                    dataTransfer: transfer,
                    clientX: box.left + 20,
                    clientY: box.top + 20,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
              },
              { plain, html },
            ),
          );
        const value = (expected: string) => settled(fieldValue(field), (text) => text === expected);
        const clear = () =>
          promise(async () => {
            await field.click();
            await page.keyboard.press("ControlOrMeta+a");
            await page.keyboard.press("Backspace");
          });

        yield* promise(() => field.click());
        yield* clipboard({
          plain: "one\ntwo\r\nthree",
          html: "<div>one</div><div>two</div><p>three <b>bold</b></p>",
        });
        expect(yield* value("one\ntwo\nthree")).toBe("one\ntwo\nthree");

        yield* clear();
        expect(yield* value("")).toBe("");
        yield* dropText("dropped\nlines", "<p>html wins</p>");
        yield* Effect.sleep("300 millis");
        expect(yield* value("")).toBe("");
        yield* clipboard({ plain: "dropped\nlines" });
        expect(yield* value("dropped\nlines")).toBe("dropped\nlines");
        expect(
          yield* promise(() => field.evaluate((element) => element.querySelector("b") === null)),
        ).toBe(true);

        // A copy and a cut event with a clipboard of its own, so that the person's clipboard stays as it is.
        const copyOrCut = (type: "copy" | "cut") =>
          promise(() =>
            field.evaluate((element, kind) => {
              const transfer = new DataTransfer();
              element.dispatchEvent(
                new ClipboardEvent(kind, {
                  clipboardData: transfer,
                  bubbles: true,
                  cancelable: true,
                }),
              );
              return { text: transfer.getData("text/plain"), types: [...transfer.types] };
            }, type),
          );
        yield* promise(async () => {
          await field.click();
          await page.keyboard.press("ControlOrMeta+a");
          await page.waitForTimeout(100);
        });
        expect(yield* copyOrCut("copy")).toStrictEqual({
          text: "dropped\nlines",
          types: ["text/plain"],
        });
        expect(yield* value("dropped\nlines")).toBe("dropped\nlines");
        expect(yield* copyOrCut("cut")).toStrictEqual({
          text: "dropped\nlines",
          types: ["text/plain"],
        });
        expect(yield* value("")).toBe("");

        yield* clipboard({ file: true });
        yield* settled(
          promise(() => conversation(window, a).images.filter({ visible: true }).count()),
          (count) => count === 1,
        );
        expect(yield* value("")).toBe("");
        yield* clipboard({ file: true, plain: "a caption" });
        yield* settled(
          promise(() => conversation(window, a).images.filter({ visible: true }).count()),
          (count) => count === 2,
        );
        expect(yield* value("a caption")).toBe("a caption");

        yield* clear();
        const lines = Array.from({ length: 5000 }, (_, each) => `line ${each}`).join("\n");
        yield* clipboard({ plain: lines });
        expect(yield* settled(fieldValue(field), (text) => text.length === lines.length)).toBe(
          lines,
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "exposes a multiline text box named Message to assistive tech, and keeps the spelling and typing attributes of the textarea",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened;
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        const nodes = yield* promise(async () => {
          await cdp.send("Accessibility.enable");
          const { nodes } = (await cdp.send("Accessibility.getFullAXTree")) as {
            nodes: Array<{
              role?: { value: string };
              name?: { value: string };
              properties?: Array<{ name: string; value: { value: unknown } }>;
              description?: { value: string };
            }>;
          };
          return nodes
            .filter((node) => node.name?.value === "Message" && node.role?.value === "textbox")
            .map((node) => ({
              role: node.role?.value,
              name: node.name?.value,
              description: node.description?.value,
              properties: Object.fromEntries(
                (node.properties ?? []).map(({ name, value }) => [name, value.value]),
              ),
            }));
        });
        expect(nodes).toHaveLength(1);
        expect(nodes[0]?.properties).toMatchObject({
          multiline: true,
          readonly: false,
          editable: "plaintext",
        });
        const attributes = yield* promise(() =>
          field.evaluate((element) => ({
            spellcheck: (element as HTMLElement).spellcheck,
            autocorrect: element.getAttribute("autocorrect"),
            autocapitalize: element.getAttribute("autocapitalize"),
            description: element.getAttribute("aria-describedby"),
            placeholder: element.getAttribute("aria-placeholder"),
          })),
        );
        expect(attributes).toStrictEqual({
          spellcheck: true,
          autocorrect: null,
          autocapitalize: null,
          description: null,
          placeholder: "Message pico",
        });
      }).pipe(Effect.scoped),
    180_000,
  );
});
