import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { homeWithAutomations, launchWithKeys, mod, plus, press } from "../test/keys-home.ts";
import { newPage } from "../test/new-session.ts";
import {
  panel,
  panels,
  pickSidebar,
  promise,
  sessionRow,
  settled,
  fieldValue,
  sidebar,
  sidebarMenu,
} from "../test/layout-window.ts";
import { FirstParty, paletteOff } from "../test/pico.ts";

const session = "01KDVDNA006WS0A7AS7VS1T4S2";

const fieldsOf = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() =>
      [...document.querySelectorAll<HTMLElement>("[data-message-field]")].map((field) => ({
        text: [...field.children].map((line) => line.textContent).join("\n"),
        focused: document.activeElement === field,
      })),
    ),
  );

const fieldIn = ({ page }: Window, n: number) =>
  promise(async () => {
    const handle = await page.waitForFunction((index) => {
      const group = document.querySelectorAll(
        ".pico-space-dock:not([hidden]) .dv-groupview:not(.dv-edge-group)",
      )[index];
      if (group === undefined) return null;
      const box = group.getBoundingClientRect();
      return (
        [...document.querySelectorAll<HTMLElement>("[data-message-field]")].find((field) => {
          const at = field.getBoundingClientRect();
          const x = at.x + at.width / 2;
          const y = at.y + at.height / 2;
          return at.width > 0 && x >= box.left && x <= box.right && y >= box.top && y <= box.bottom;
        }) ?? null
      );
    }, n);
    return handle.asElement() as NonNullable<ReturnType<typeof handle.asElement>>;
  });

const other = "01KDVDNA006WS0A7AS7VS1T4S3";

const withHalfAThought = (second = false) =>
  Effect.gen(function* () {
    const { home, script, workspace } = yield* homeWithAutomations(paletteOff);
    for (const id of second ? [session, other] : [session])
      yield* Effect.andThen(
        script("pico/loop/create", {
          id,
          cwd: `${home.dir}/harbor`,
          model: { provider: "anthropic", model: "claude-fable-5" },
        }),
        script("pico/workspaces/open", {
          workspace: workspace ?? "",
          session: id,
        }),
      );
    const window = yield* launchWithKeys(home.home, yield* tempDir);
    const { page } = window;
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* pickSidebar(window, "Sessions");
    if (second) {
      yield* promise(() => sessionRow(window, other).click());
      yield* settled(panels(window), (shown) => shown.length === 1);
      yield* promise(() => sessionRow(window, session).click({ modifiers: ["ControlOrMeta"] }));
      yield* settled(panels(window), (shown) => shown.length === 2);
    } else yield* promise(() => sessionRow(window, session).click());
    const field = yield* fieldIn(window, second ? 1 : 0);
    yield* promise(() => field.click());
    yield* promise(() => page.keyboard.type("half a thought"));
    return window;
  });

const typedInTheNewTab = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(
      fieldsOf(window),
      (fields) => fields.length === 2 && fields[1]?.focused === true,
      "20 seconds",
    );
    yield* promise(() => window.page.keyboard.type("found"));
    expect(yield* fieldsOf(window)).toStrictEqual([
      { text: "half a thought", focused: false },
      { text: "found", focused: true },
    ]);
    yield* promise(() => panel(window, 0).getByRole("tab").first().click());
    const first = window.page.locator("[data-message-field]").first();
    yield* settled(
      promise(() => first.isVisible()),
      (visible) => visible,
      "20 seconds",
    );
    expect(yield* fieldValue(first)).toBe("half a thought");
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a new session opened while typing in the desktop window", (it) => {
  it.effect(
    "takes the typing from Mod+T and Enter on New session",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        yield* press(window, mod("t"));
        yield* promise(() => window.page.getByRole("menuitem", { name: "New session" }).waitFor());
        yield* press(window, "Enter");
        yield* typedInTheNewTab(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "takes the typing from Mod+N",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        yield* press(window, mod("n"));
        yield* typedInTheNewTab(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "takes the typing from a click on + and on New session",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        yield* promise(async () => {
          await plus(window).click();
          await window.page.getByRole("menuitem", { name: "New session" }).click();
        });
        yield* typedInTheNewTab(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "takes the typing from Mod+T and a click on New session",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        yield* press(window, mod("t"));
        yield* promise(() => window.page.getByRole("menuitem", { name: "New session" }).click());
        yield* typedInTheNewTab(window);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leaves the focus on the tab or in its content when Mod+T opens a page with no field to type in, and takes Mod+T again at once",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        const { page } = window;
        yield* press(window, mod("t"));
        yield* promise(() => page.getByRole("menuitem", { name: "Settings", exact: true }).focus());
        yield* press(window, "Enter");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        yield* promise(() => page.waitForTimeout(500));
        const where = yield* promise(() =>
          page.evaluate(() => {
            const active = document.activeElement;
            return {
              onPage: active === document.body,
              inTab: active?.closest(".dv-tab, .pico-tab") !== null,
            };
          }),
        );
        expect(where).toStrictEqual({ onPage: false, inTab: true });
        yield* press(window, mod("t"));
        yield* promise(() => page.getByRole("menu").waitFor());
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps a click into a field of another Panel made right after Mod+N",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought(true);
        yield* press(window, mod("n"));
        const field = yield* fieldIn(window, 0);
        yield* promise(() => field.click());
        yield* settled(panels(window), (shown) => shown[1]?.length === 2, "20 seconds");
        yield* promise(() => window.page.waitForTimeout(1_000));
        yield* promise(() => window.page.keyboard.type("!"));
        expect(
          yield* promise(() =>
            field.evaluate((element) =>
              [...element.children].map((line) => line.textContent).join("\n"),
            ),
          ),
        ).toBe("!");
        expect(
          yield* promise(() => field.evaluate((element) => element === document.activeElement)),
        ).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps a click into a frame of the page made right after Mod+N, although the frame sends the window no focus event",
    () =>
      Effect.gen(function* () {
        const window = yield* withHalfAThought();
        const { page } = window;
        yield* promise(() =>
          page.evaluate(() => {
            const frame = document.createElement("iframe");
            frame.title = "View";
            frame.srcdoc = "<input aria-label='Inside'>";
            frame.style.cssText =
              "position:fixed;right:0;bottom:0;width:240px;height:60px;z-index:99";
            document.body.append(frame);
          }),
        );
        const inside = page.frameLocator('iframe[title="View"]').getByLabel("Inside");
        yield* promise(() => inside.waitFor());
        yield* press(window, mod("n"));
        yield* promise(() => inside.click());
        yield* settled(panels(window), (shown) => shown[0]?.length === 2, "20 seconds");
        yield* promise(() => page.waitForTimeout(1_000));
        yield* promise(() => page.keyboard.type("!"));
        expect(yield* promise(() => inside.inputValue())).toBe("!");
        expect(
          yield* promise(() =>
            page.evaluate(() => document.activeElement?.tagName.toLowerCase() ?? null),
          ),
        ).toBe("iframe");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the focus in the window when Mod+N starts an automation from the page of its execution",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* sidebarMenu(window, "Automations");
        yield* promise(() =>
          sidebar(window).getByRole("button", { name: "nightly-tests" }).click(),
        );
        yield* promise(() => page.getByRole("heading", { name: "nightly-tests" }).waitFor());
        yield* press(window, mod("n"));
        const stop = page.getByRole("button", { name: "Stop" });
        yield* promise(() => stop.waitFor());
        yield* promise(() => stop.focus());
        yield* press(window, mod("n"));
        yield* promise(() => page.waitForTimeout(1_500));
        expect(
          yield* promise(() => page.evaluate(() => document.activeElement === document.body)),
        ).toBe(false);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the focus in the window when Mod+N shows the page of an automation that needs a payload, over the tab the person types in",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(paletteOff);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* sidebarMenu(window, "Automations");
        yield* promise(() => sidebar(window).getByRole("button", { name: "release" }).click());
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        yield* press(window, mod("t"));
        yield* promise(() => page.getByRole("menuitem", { name: "New session" }).waitFor());
        yield* press(window, "Enter");
        yield* promise(() => newPage(window).field.waitFor());
        yield* promise(() => newPage(window).field.click());
        yield* press(window, mod("n"));
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        yield* promise(() => page.waitForTimeout(1_500));
        expect(
          yield* promise(() => page.evaluate(() => document.activeElement === document.body)),
        ).toBe(false);
      }).pipe(Effect.scoped),
    240_000,
  );
});
