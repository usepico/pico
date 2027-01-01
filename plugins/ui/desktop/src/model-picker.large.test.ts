import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { drawn, plain } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory, readFile, writeFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp, type Window } from "../test/electron.ts";
import { boxOf, click, openFromTree, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, replyTo, scriptOn, startDaemon } from "../test/pico.ts";

const s1 = "01KDVDNA006WS0A7AS7VS1T4S1";
const fable = { provider: "anthropic", model: "claude-fable-5" };

// A window on a home whose workspace demo holds s1, with s1 opened.
const opened = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/demo`;
  yield* makeDirectory(project);
  const { id: workspace } = (yield* script("pico/workspaces/create", {
    name: "demo",
    projects: [project],
  })) as { readonly id: string };
  yield* script("pico/loop/create", { id: s1, cwd: project, model: fable });
  yield* script("pico/workspaces/open", { workspace, session: s1 });
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* settled(panels(window), (layout) => layout.length === 1);
  yield* openFromTree(window, s1);
  yield* promise(() => fieldOf(window).waitFor());
  return { home, daemon, window };
});

const fieldOf = ({ page }: Window) => page.getByRole("textbox", { name: "Message" });
const chipOf = ({ page }: Window) => page.getByRole("button", { name: /^Model: / });
const popupOf = ({ page }: Window) => page.getByRole("dialog", { name: "Model" });

// The picker's box once its opening animation, which scales it a little, is over.
const restingBoxOf = (window: Window) =>
  Effect.andThen(
    promise(() =>
      popupOf(window).evaluate((popup) =>
        Promise.all(popup.getAnimations().map((animation) => animation.finished)),
      ),
    ),
    boxOf(popupOf(window)),
  );

const openPicker = (window: Window) =>
  promise(async () => {
    await chipOf(window).click();
    await expect
      .poll(() => window.page.getByTestId("models-ui/option").filter({ visible: true }).count(), {
        timeout: 30_000,
      })
      .toBeGreaterThan(0);
  });

const press = ({ page }: Window, key: string) => promise(() => page.keyboard.press(key));

// The chip names the model in its accessible name and shows it, with the effort after a dot.
const chipSays = (window: Window, name: string) =>
  promise(async () => {
    const chip = window.page.getByRole("button", { name: `Model: ${name}`, exact: true });
    await chip.waitFor({ timeout: 5_000 });
    expect(
      await chip
        .getByTestId("models-ui/chip-name")
        .evaluate((label) => [...label.childNodes].map((node) => node.textContent).join(" · ")),
    ).toBe(name);
  });

const isActiveShown = ({ page }: Window) =>
  promise(() =>
    page.getByRole("listbox", { name: "Models" }).evaluate((list) => {
      const row = list.querySelector("[data-active]")?.getBoundingClientRect();
      const { top, bottom } = list.getBoundingClientRect();
      return row !== undefined && row.top >= top && row.bottom <= bottom;
    }),
  );

// The picker's left edge from the chip's, its width, and the gap between its lower edge and the chip.
const placeOf = (window: Window) =>
  Effect.gen(function* () {
    const popup = yield* restingBoxOf(window);
    const chip = yield* boxOf(chipOf(window));
    return {
      left: popup.x - chip.x,
      width: popup.width,
      gap: Math.round(chip.y - (popup.y + popup.height)),
    };
  });

const Request = Schema.Struct({
  model: Schema.String,
  messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.Unknown })),
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the model picker in the desktop window", (it) => {
  it.effect(
    "stands above the model chip and shows the active row, takes an image pasted while it is open, and the next message goes with that image to the model picked there",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* opened;
        yield* chipSays(window, "Claude Fable 5");
        yield* openPicker(window);
        expect(yield* placeOf(window)).toStrictEqual({ left: 0, width: 372, gap: 8 });
        const list = window.page.getByRole("listbox", { name: "Models" });
        const [whole = 0, shown = 0] = yield* promise(() =>
          list.evaluate(({ scrollHeight, clientHeight }) => [scrollHeight, clientHeight]),
        );
        expect(whole).toBeGreaterThan(shown);
        const rows = yield* promise(() => window.page.getByRole("option").count());
        for (let row = 0; row < rows; row++) {
          yield* press(window, "ArrowDown");
          yield* settled(isActiveShown(window), (active) => active);
        }

        const png = yield* drawn(plain(30, 90));
        yield* promise(() =>
          window.page.getByRole("combobox", { name: "Search models" }).evaluate(
            (search, bytes) => {
              const clipboardData = new DataTransfer();
              const file = new File([new Uint8Array(bytes)], "a.png", { type: "image/png" });
              clipboardData.items.add(file);
              search.dispatchEvent(
                new ClipboardEvent("paste", { clipboardData, bubbles: true, cancelable: true }),
              );
            },
            [...png],
          ),
        );
        yield* promise(() => window.page.getByLabel("Attached images").locator("img").waitFor());
        yield* promise(() => window.page.keyboard.type("opus 5.5"));
        yield* press(window, "Enter");
        yield* promise(() =>
          popupOf(window).getByRole("button", { name: "Effort High", exact: true }).click(),
        );
        yield* chipSays(window, "Claude Opus 5.5 · High");
        yield* promise(() => fieldOf(window).fill("look"));
        yield* promise(() => fieldOf(window).press("Enter"));
        yield* promise(() => window.page.getByText(replyTo("look")).waitFor());
        const { model, messages } = yield* Effect.orDie(
          Schema.decodeUnknownEffect(Request)(home.requests[0]?.body),
        );
        expect(home.requests).toHaveLength(1);
        expect(model).toBe("claude-opus-5-5");
        expect(messages.at(-1)?.content).toMatchObject([{ text: "look" }, { type: "image" }]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "keeps the whole picker in a window as wide as a phone, and once pico/models-ui is off the composer sends without it",
    () =>
      Effect.gen(function* () {
        const { home, daemon, window } = yield* opened;
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) => {
            const [shown] = BrowserWindow.getAllWindows();
            shown?.setMinimumSize(200, 200);
            shown?.setContentSize(360, 780);
          }),
        );
        yield* settled(
          promise(() => window.page.evaluate(() => innerWidth)),
          (width) => width === 360,
        );
        yield* openPicker(window);
        const { x, y, width, height } = yield* restingBoxOf(window);
        const chip = yield* boxOf(chipOf(window));
        expect(width).toBe(344);
        expect([x >= 0, x + width <= 360, y + height <= chip.y]).toStrictEqual([true, true, true]);
        expect(
          yield* promise(() => window.page.evaluate(() => document.documentElement.scrollWidth)),
        ).toBe(360);
        yield* press(window, "Escape");

        yield* daemon.stop;
        const file = `${home.home}/user/pico.toml`;
        const off = '[plugins."@usepico/models-ui"]\nenabled = false\n';
        yield* writeFile(file, `${yield* readFile(file)}${off}`);
        const { report } = yield* startDaemon(home);
        expect(report).toMatch(/^@usepico\/models-ui .* off +disabled in pico\.toml$/mu);
        yield* promise(() => chipOf(window).waitFor({ state: "detached", timeout: 15_000 }));
        yield* promise(() => fieldOf(window).fill("hello"));
        yield* click(window.page.locator("form"), "Send");
        yield* promise(() => window.page.getByText(replyTo("hello")).waitFor());
        const alerts = yield* promise(() => window.page.getByRole("alert").allInnerTexts());
        expect(alerts.filter((text) => text !== "")).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
