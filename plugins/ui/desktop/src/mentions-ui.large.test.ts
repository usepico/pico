import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { a, conversation, inputsOf, open } from "../test/drafts.ts";
import { BuiltApp, envWith, openApp, quit } from "../test/electron.ts";
import { promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import { tempDir } from "@usepico/kernel/testing";
import {
  skillNames,
  moreSkills,
  skillMarker,
  requestTextOf,
  opened,
  shapeOf,
  listOf,
  explained,
  shown,
  closed,
} from "../test/mentions-window.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("typing @ in the message field of the desktop window", (it) => {
  it.effect(
    "sends a skill picked with @ as its marker, and the model's request, the row and the draft show it",
    () =>
      Effect.gen(function* () {
        const { home, window, field, section } = yield* opened();
        const { page } = window;
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("use @harbor-r"));
        const list = yield* shown(window, 1);
        expect(list.groups).toStrictEqual(["Skills"]);
        expect(list.options).toStrictEqual(["harbor-review"]);
        yield* promise(() => page.keyboard.press("Enter"));
        expect(yield* settled(shapeOf(field), (text) => text.includes("["))).toBe(
          "use [harbor-review] ",
        );
        yield* promise(() => page.keyboard.type("please"));
        yield* promise(() => page.keyboard.press("Enter"));
        const marker = skillMarker(home.dir, "harbor-review");
        expect(
          (yield* settled(inputsOf(home.home, a), (messages) => messages.length === 1))[0],
        ).toBe(`use ${marker} please +0`);
        const row = section.getByLabel("User").locator("[data-mention]");
        yield* promise(() => row.waitFor());
        expect(yield* promise(() => row.getAttribute("aria-label"))).toBe("harbor-review");
        const path = `${home.dir}/.agents/skills/harbor-review/SKILL.md`;
        const requestText = Effect.sync(() => home.requests.map(({ body }) => requestTextOf(body)));
        expect(
          (yield* settled(requestText, (texts) => texts.some((text) => text.includes("<mention"))))
            .filter((text) => text.includes("<mention"))
            .at(-1),
        ).toBe(
          `use @harbor-review please\n\n<mention name="@harbor-review" type="pico/skills/skill">\n${path}\n</mention>`,
        );
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens the list for an @ at a line start and after white space and a Han character, not inside a word, takes Up, Down, Tab, Enter and Escape, and sends the text when nothing matches",
    () =>
      Effect.gen(function* () {
        const { home, window, field } = yield* opened();
        const { page } = window;
        const press = (key: string) => promise(() => page.keyboard.press(key));
        const type = (text: string) => promise(() => page.keyboard.type(text));
        const clear = promise(async () => {
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Backspace");
        });
        yield* promise(() => field.click());

        yield* type("me@example.com");
        yield* Effect.sleep("400 millis");
        expect((yield* listOf(window)).text).toBeNull();
        yield* clear;

        yield* type("@");
        expect((yield* shown(window, 7)).options).toStrictEqual([
          "harbor-deploy",
          "harbor-review",
          "kelp-notes",
          "write-plugin",
          "New session",
          "executions",
          "scratch",
        ]);
        yield* type("harbor");
        expect((yield* shown(window, 2)).selected).toStrictEqual(["harbor-deploy"]);
        yield* press("ArrowDown");
        expect((yield* listOf(window)).selected).toStrictEqual(["harbor-review"]);
        yield* press("ArrowDown");
        expect((yield* listOf(window)).selected).toStrictEqual(["harbor-deploy"]);
        yield* press("ArrowUp");
        expect((yield* listOf(window)).selected).toStrictEqual(["harbor-review"]);
        yield* press("Tab");
        expect(yield* settled(shapeOf(field), (text) => text.includes("["))).toBe(
          "[harbor-review] ",
        );
        yield* clear;

        yield* type("@kelp");
        yield* shown(window, 1);
        yield* press("Escape");
        yield* closed(window);
        yield* type("-n");
        yield* Effect.sleep("300 millis");
        expect((yield* listOf(window)).text).toBeNull();
        const sent = (count: number) =>
          settled(inputsOf(home.home, a), (messages) => messages.length === count);
        yield* press("Enter");
        yield* sent(1);
        yield* type("@zzz");
        yield* press("Enter");
        yield* sent(2);
        yield* type("@types/node");
        yield* press("Enter");
        expect(yield* sent(3)).toStrictEqual(["@kelp-n +0", "@zzz +0", "@types/node +0"]);

        yield* type("\u4f60");
        yield* type("@");
        expect((yield* shown(window, 7)).options).toHaveLength(7);
        yield* press("Escape");
        yield* clear;
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "removes a chip whole with each key that deletes beside it, steps over it with an arrow, brings it back with undo, and copies, cuts and pastes it as its marker",
    () =>
      Effect.gen(function* () {
        const { home, window, field, userData, problems } = yield* opened();
        const { page } = window;
        const press = (key: string) => promise(() => page.keyboard.press(key));
        const type = (text: string) => promise(() => page.keyboard.type(text));
        const clear = promise(async () => {
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Backspace");
        });
        let steps = 0;
        const shape = (expected: string) =>
          explained(
            window,
            problems,
            settled(shapeOf(field), (text) => text === expected),
            `${++steps}:${expected}`,
          );
        const pick = (query: string) =>
          Effect.gen(function* () {
            yield* type(query);
            yield* explained(
              window,
              problems,
              settled(listOf(window), (list) => list.options.length > 0),
              `pick ${query} after ${steps}`,
            );
            yield* press("Enter");
          });
        yield* promise(() => field.click());

        yield* pick("@kelp");
        yield* shape("[kelp-notes] ");
        yield* press("Backspace");
        yield* press("Backspace");
        yield* shape("");
        yield* press("ControlOrMeta+z");
        yield* shape("[kelp-notes]");
        yield* press("ControlOrMeta+z");
        yield* shape("[kelp-notes] ");
        yield* press("ControlOrMeta+z");
        yield* shape("@kelp");

        yield* clear;
        for (const keys of ["Backspace", "Alt+Backspace", "Control+Backspace"]) {
          yield* pick("@kelp");
          yield* press("Backspace");
          yield* shape("[kelp-notes]");
          yield* press(keys);
          yield* shape("");
          yield* press("ControlOrMeta+z");
          yield* shape("[kelp-notes]");
          yield* clear;
        }
        yield* type("a ");
        yield* pick("@kelp");
        yield* press("Backspace");
        yield* press("ArrowLeft");
        yield* press("Delete");
        yield* shape("a ");
        yield* press("ControlOrMeta+z");
        yield* shape("a [kelp-notes]");
        if (process.platform === "darwin") {
          yield* press("End");
          yield* press("Meta+Backspace");
          yield* shape("");
        }
        yield* clear;

        yield* type("a ");
        yield* pick("@kelp");
        yield* type("b");
        yield* shape("a [kelp-notes] b");
        for (let each = 0; each < 3; each++) yield* press("ArrowLeft");
        yield* press("ArrowRight");
        yield* type("X");
        yield* shape("a [kelp-notes]X b");
        yield* clear;

        yield* pick("@harbor-r");
        yield* type("and ");
        yield* pick("@kelp");
        yield* shape("[harbor-review] and [kelp-notes] ");
        // Events with a clipboard of their own, so that the clipboard of the person who runs the file stays as it is.
        const clip = (kind: "copy" | "cut" | "paste", text?: string) =>
          promise(() =>
            field.evaluate(
              (element, [type, given]) => {
                const data = new DataTransfer();
                if (given !== undefined) data.setData("text/plain", given);
                element.dispatchEvent(
                  new ClipboardEvent(type as string, {
                    clipboardData: data,
                    bubbles: true,
                    cancelable: true,
                  }),
                );
                return data.getData("text/plain");
              },
              [kind, text] as const,
            ),
          );
        yield* press("ControlOrMeta+a");
        yield* promise(() => page.waitForTimeout(100));
        const copied = yield* clip("copy");
        expect(copied).toContain("](mention:pico/skills/skill?id=");
        yield* press("Backspace");
        yield* shape("");
        yield* clip("paste", copied);
        yield* shape("[harbor-review] and [kelp-notes] ");
        yield* press("ControlOrMeta+a");
        yield* promise(() => page.waitForTimeout(100));
        expect(yield* clip("cut")).toBe(copied);
        yield* shape("");
        yield* clip("paste", copied);
        yield* shape("[harbor-review] and [kelp-notes] ");
        yield* press("ControlOrMeta+z");
        yield* clear;

        for (const [label, shown] of [
          ["mystery", "mystery"],
          ["%5Bid%5D.tsx", "[id].tsx"],
        ] as const) {
          yield* promise(() =>
            field.evaluate((element, text) => {
              const data = new DataTransfer();
              data.setData("text/plain", text);
              element.dispatchEvent(
                new ClipboardEvent("paste", {
                  clipboardData: data,
                  bubbles: true,
                  cancelable: true,
                }),
              );
            }, `[@${label}](mention:acme/gone/thing?id=7)`),
          );
          yield* shape(`[${shown}]`);
          yield* clear;
        }

        yield* pick("@harbor-r");
        yield* type("kept");
        yield* Effect.sleep("1 second");
        yield* quit(window);
        const again = yield* openApp(yield* BuiltApp, {
          userData,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        yield* open(again, a);
        expect(
          yield* settled(shapeOf(conversation(again, a).field), (text) => text.includes("[")),
        ).toBe("[harbor-review] kept");
        expect(problems.filter((each) => /^error|uncaught/iu.test(each))).toStrictEqual([]);
        yield* quit(again);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the caret visible and typable beside chips at both ends of a line, between two chips and alone in the field, composes through an input method beside them, and sends no text for a letter and Enter typed at once",
    () =>
      Effect.gen(function* () {
        const { home, window, field, problems } = yield* opened();
        const { page } = window;
        const press = (key: string) => promise(() => page.keyboard.press(key));
        const type = (text: string) => promise(() => page.keyboard.type(text));
        const clear = promise(async () => {
          await page.keyboard.press("ControlOrMeta+a");
          await page.keyboard.press("Backspace");
        });
        let steps = 0;
        const shape = (expected: string) =>
          explained(
            window,
            problems,
            settled(shapeOf(field), (text) => text === expected),
            `${++steps}:${expected}`,
          );
        const pick = (query: string) =>
          Effect.gen(function* () {
            yield* type(query);
            yield* explained(
              window,
              problems,
              settled(listOf(window), (list) => list.options.length > 0),
              `pick ${query} after ${steps}`,
            );
            yield* press("Enter");
          });
        const cdp = yield* promise(() => window.page.context().newCDPSession(window.page));
        const ime = (composing: string, committed: string) =>
          Effect.gen(function* () {
            yield* promise(() =>
              cdp.send("Input.imeSetComposition", {
                text: composing,
                selectionStart: composing.length,
                selectionEnd: composing.length,
              }),
            );
            yield* Effect.sleep("100 millis");
            yield* promise(() => cdp.send("Input.insertText", { text: committed }));
            yield* Effect.sleep("200 millis");
          });
        yield* promise(() => field.click());

        yield* pick("@kelp");
        yield* press("Backspace");
        yield* shape("[kelp-notes]");
        yield* type("x");
        yield* shape("[kelp-notes]x");
        yield* press("Home");
        yield* type("y");
        yield* shape("y[kelp-notes]x");
        yield* clear;

        yield* pick("@harbor-r");
        yield* press("Backspace");
        yield* pick("@kelp");
        yield* press("Backspace");
        yield* shape("[harbor-review][kelp-notes]");
        yield* press("ArrowLeft");
        yield* ime("ni", "\u4f60");
        yield* shape("[harbor-review]\u4f60[kelp-notes]");
        yield* press("End");
        yield* ime("hao", "\u597d");
        yield* shape("[harbor-review]\u4f60[kelp-notes]\u597d");
        yield* press("Home");
        yield* ime("shi", "\u662f");
        yield* shape("\u662f[harbor-review]\u4f60[kelp-notes]\u597d");
        yield* clear;

        yield* pick("@kelp");
        yield* press("Backspace");
        const chip = field.locator("[data-mention]");
        const box = yield* promise(() => chip.boundingBox());
        if (box === null) return yield* Effect.die("no chip box");
        yield* promise(() => page.mouse.click(box.x + box.width * 0.8, box.y + box.height / 2));
        yield* type("R");
        yield* promise(() => page.mouse.click(box.x + box.width * 0.2, box.y + box.height / 2));
        yield* type("L");
        yield* shape("L[kelp-notes]R");
        yield* clear;

        yield* type("@kelp");
        yield* press("Enter");
        yield* Effect.sleep("1500 millis");
        yield* shape("[kelp-notes] ");
        expect(yield* inputsOf(home.home, a)).toStrictEqual([]);
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "keeps the list inside a small window and scrolls it, and cuts the name of a long chip inside the field",
    () =>
      Effect.gen(function* () {
        const long = `very-long-skill-name-${"x".repeat(100)}`;
        const { window, field, home } = yield* opened("", [...skillNames, ...moreSkills, long]);
        const { page, app } = window;
        yield* promise(() =>
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(520, 380)),
        );
        yield* Effect.sleep("500 millis");
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@"));
        yield* settled(listOf(window), (list) => list.options.length > 7);
        const box = yield* promise(() =>
          page.evaluate(() => {
            const list = [
              ...document.querySelectorAll<HTMLElement>(
                '[role="listbox"][aria-label="Suggestions"]:not([hidden])',
              ),
            ].find((one) => one.querySelector('[role="option"]') !== null);
            const rect = list?.getBoundingClientRect();
            return {
              top: rect?.top ?? -1,
              bottom: rect?.bottom ?? -1,
              left: rect?.left ?? -1,
              right: rect?.right ?? -1,
              scrolls: (list?.scrollHeight ?? 0) > (list?.clientHeight ?? 0),
              height: innerHeight,
              width: innerWidth,
            };
          }),
        );
        expect(box.top).toBeGreaterThanOrEqual(0);
        expect(box.bottom).toBeLessThanOrEqual(box.height);
        expect(box.left).toBeGreaterThanOrEqual(0);
        expect(box.right).toBeLessThanOrEqual(box.width);
        expect(box).toMatchObject({ scrolls: true });
        yield* promise(() => page.keyboard.type("very-long"));
        yield* settled(listOf(window), (list) => list.options.length === 1);
        yield* promise(() => page.keyboard.press("Enter"));
        const widths = yield* promise(() =>
          field.evaluate((element) => {
            const chip = element.querySelector<HTMLElement>("[data-mention]");
            return [
              chip?.getBoundingClientRect().width ?? 0,
              element.getBoundingClientRect().width,
            ];
          }),
        );
        expect(widths[0]).toBeLessThanOrEqual(widths[1] ?? 0);
        expect(home.dir).toBeDefined();
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "draws a chip in a narrow Panel in dark mode inside the field, with text that reads against its background",
    () =>
      Effect.gen(function* () {
        const { window, field } = yield* opened();
        const { page, app } = window;
        yield* promise(() => page.emulateMedia({ colorScheme: "dark" }));
        yield* promise(() =>
          app.evaluate(({ BrowserWindow }) => BrowserWindow.getAllWindows()[0]?.setSize(380, 600)),
        );
        yield* promise(() => field.click());
        yield* promise(() => page.keyboard.type("@kelp"));
        yield* settled(listOf(window), (list) => list.options.length === 1);
        yield* promise(() => page.keyboard.press("Enter"));
        yield* settled(shapeOf(field), (text) => text === "[kelp-notes] ");
        const look = yield* promise(() =>
          field.evaluate((element) => {
            const chip = element.querySelector<HTMLElement>("[data-mention]");
            if (chip === null) throw new Error("no chip");
            const channels = (color: string) =>
              (color.match(/[\d.]+/gu) ?? []).map(Number) as number[];
            const light = ([r, g, b]: ReadonlyArray<number>) => {
              const lin = (c: number) => {
                const x = (c ?? 0) / 255;
                return x <= 0.03928 ? x / 12.92 : ((x + 0.055) / 1.055) ** 2.4;
              };
              return 0.2126 * lin(r ?? 0) + 0.7152 * lin(g ?? 0) + 0.0722 * lin(b ?? 0);
            };
            let behind: Element | null = chip;
            let background = channels(getComputedStyle(chip).backgroundColor);
            while (background[3] === 0 && behind !== null) {
              behind = behind.parentElement;
              background = channels(
                behind === null ? "rgb(0,0,0)" : getComputedStyle(behind).backgroundColor,
              );
            }
            const text = channels(getComputedStyle(chip).color);
            const [hi, lo] = [light(text), light(background)].sort((x, y) => y - x) as [
              number,
              number,
            ];
            return {
              contrast: (hi + 0.05) / (lo + 0.05),
              fits:
                chip.getBoundingClientRect().right <= element.getBoundingClientRect().right &&
                chip.getBoundingClientRect().left >= element.getBoundingClientRect().left,
            };
          }),
        );
        expect(look.fits).toBe(true);
        expect(look.contrast).toBeGreaterThanOrEqual(4.5);
        console.warn("RUN dark narrow chip:", Bun.inspect(look));
        yield* quit(window);
      }).pipe(Effect.scoped),
    300_000,
  );
});
