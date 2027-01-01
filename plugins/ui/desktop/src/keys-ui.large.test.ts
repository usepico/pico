import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  closeTab,
  contentOf,
  drag,
  fieldValue,
  launch,
  openFromMenu,
  panel,
  panels,
  pickSidebar,
  promise,
  settled,
  shownIn,
  sidebar,
  sidebarMenu,
  sidebarToggle,
} from "../test/layout-window.ts";
import {
  cleanup,
  focused,
  groupsIn,
  homeWithAutomations,
  keysButton,
  keysList,
  keysPlugin,
  launchWithKeys,
  leftToBrowser,
  message,
  mod,
  nightly,
  press,
  release,
  startedOf,
  tabHeader,
  writtenHere,
} from "../test/keys-home.ts";
import { betweenPico, newPage } from "../test/new-session.ts";
import { FirstParty } from "../test/pico.ts";

const focusIsOn = (locator: Locator) =>
  promise(() => locator.evaluate((element) => element === document.activeElement));

const pressed = (window: Parameters<typeof sidebarToggle>[0]) =>
  promise(() => sidebarToggle(window).getAttribute("aria-pressed"));

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the keyboard shortcuts of the desktop window", (it) => {
  it.effect(
    "make Mod+N follow the sidebar, open a new session or start the automation of the page in use, say why when none is open, do the same with the sidebar hidden, and list themselves on Mod+/ and the button",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");

        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).section.waitFor());
        yield* closeTab(window, newPage(window).section);
        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "false");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).section.waitFor());
        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "true");

        yield* sidebarMenu(window, "Automations");
        yield* promise(() =>
          sidebar(window).getByRole("button", { name: "nightly-tests" }).click(),
        );
        yield* promise(() => page.getByRole("heading", { name: "nightly-tests" }).waitFor());
        yield* press(window, mod("n"));
        yield* promise(() => page.getByRole("button", { name: "Stop" }).waitFor());
        yield* settled(startedOf(script, nightly), (n) => n === 1);

        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "false");
        yield* press(window, mod("n"));
        yield* settled(startedOf(script, nightly), (n) => n === 2);
        yield* settled(
          promise(() => page.getByRole("button", { name: "Stop" }).count()),
          (n) => n === 1,
        );

        for (const _ of [1, 2])
          yield* closeTab(
            window,
            page
              .getByRole("button", { name: "Stop" })
              .or(page.getByRole("heading", { name: "nightly-tests" }))
              .first(),
          );
        yield* press(window, mod("n"));
        yield* promise(() => page.getByText("Open an automation to start it.").waitFor());
        expect(yield* startedOf(script, nightly)).toBe(2);
        yield* press(window, mod("l"));
        yield* settled(focused(window), (now) => now === "textbox Message");

        yield* press(window, mod("b"));
        yield* promise(() => sidebar(window).getByRole("button", { name: "release" }).click());
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        yield* press(window, mod("n"));
        yield* settled(focusIsOn(page.getByRole("tab", { name: "release" })), (is) => is);
        expect(yield* startedOf(script, release)).toBe(0);

        yield* promise(() => sidebarToggle(window).focus());
        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        expect(yield* groupsIn(window)).toStrictEqual(
          [
            [
              "Everywhere",
              "Close tabCtrl+W",
              "Close windowCtrl+Shift+W",
              "Open a tabCtrl+T",
              "Go to tabCtrl+1…9",
              "Reopen closedCtrl+Shift+T",
              "Toggle sidebarCtrl+B",
              "Keyboard shortcutsCtrl+/",
              "Next recent tabCtrl+Tab",
              "Previous recent tabCtrl+Shift+Tab",
              "Focus message fieldCtrl+L",
              "SearchCtrl+K",
              "Open settingsCtrl+,",
            ],
            ["Automations sidebar showing now", "Start automationCtrl+N"],
            ["Sessions sidebar", "New sessionCtrl+N"],
          ].map((group) => group.map((row) => writtenHere(row))),
        );
        yield* press(window, "Escape");
        yield* settled(
          promise(() => keysList(window).isVisible()),
          (visible) => !visible,
        );
        expect(
          yield* promise(() => sidebarToggle(window).evaluate((b) => b === document.activeElement)),
        ).toBe(true);
        const [button, end] = yield* promise(() =>
          Promise.all([
            keysButton(window).boundingBox(),
            page.locator(".pico-bar-end").boundingBox(),
          ]),
        );
        expect((button?.x ?? 0) + (button?.width ?? 0)).toBeCloseTo(
          (end?.x ?? 1) + (end?.width ?? 0),
          0,
        );
        yield* promise(() => keysButton(window).click());
        yield* promise(() => keysList(window).waitFor());
        yield* press(window, "Escape");
        expect(yield* shownIn(window, 0)).toBeDefined();
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leave the focus where the person put it while the start of an automation that needs a payload is still on its way to pico, and still give it to the tab when they did nothing",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        const wire = yield* betweenPico(window);
        yield* promise(() => keysButton(window).waitFor());
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Automations");
        yield* promise(() => sidebar(window).getByRole("button", { name: "release" }).click());
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        const title = page.getByRole("tab", { name: "release" });
        const answeredOnce = (count: number) =>
          settled(wire.answered, (answered) => answered === count);
        // A focus step of the tab runs within a few frames of the answer, so wait a second past it.
        const afterAnswer = promise(() => page.waitForTimeout(1_000));

        yield* wire.hold("pico/automation/start");
        yield* press(window, mod("n"));
        yield* settled(wire.waiting, (waiting) => waiting === 1);
        yield* promise(() => sidebarToggle(window).click());
        yield* wire.release;
        yield* answeredOnce(1);
        yield* afterAnswer;
        expect(yield* focusIsOn(sidebarToggle(window))).toBe(true);
        expect(yield* focusIsOn(title)).toBe(false);

        yield* wire.hold("pico/automation/start");
        yield* press(window, mod("n"));
        yield* settled(wire.waiting, (waiting) => waiting === 1);
        yield* wire.release;
        yield* answeredOnce(2);
        yield* settled(focusIsOn(title), (is) => is);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leave the focus in a frame the person clicked into while the start of an automation is still on its way to pico, although the frame sends the window no focus event",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        const wire = yield* betweenPico(window);
        yield* promise(() => keysButton(window).waitFor());
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Automations");
        yield* promise(() => sidebar(window).getByRole("button", { name: "release" }).click());
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        const title = page.getByRole("tab", { name: "release" });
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

        yield* wire.hold("pico/automation/start");
        yield* press(window, mod("n"));
        yield* settled(wire.waiting, (waiting) => waiting === 1);
        yield* promise(() => inside.click());
        yield* wire.release;
        yield* settled(wire.answered, (answered) => answered === 1);
        yield* promise(() => page.waitForTimeout(1_000));
        expect(
          yield* promise(() => page.evaluate(() => document.activeElement?.tagName ?? null)),
        ).toBe("IFRAME");
        expect(yield* focusIsOn(title)).toBe(false);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "give the tab the focus when the search box that started the command has closed and given the focus back while the start is still on its way to pico",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        const wire = yield* betweenPico(window);
        yield* promise(() => keysButton(window).waitFor());
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Automations");
        yield* promise(() => sidebar(window).getByRole("button", { name: "release" }).click());
        yield* promise(() => page.getByRole("heading", { name: "release" }).waitFor());
        const title = page.getByRole("tab", { name: "release" });
        yield* promise(() => sidebarToggle(window).focus());

        yield* wire.hold("pico/automation/start");
        yield* press(window, mod("k"));
        const box = page.getByRole("dialog", { name: "Search" });
        yield* promise(() => box.waitFor());
        yield* promise(() => page.keyboard.type("Start automation"));
        yield* promise(() => box.getByRole("option", { name: /Start automation/u }).waitFor());
        yield* press(window, "Enter");
        yield* settled(wire.waiting, (waiting) => waiting === 1);
        yield* promise(() => box.waitFor({ state: "hidden" }));
        yield* settled(focusIsOn(sidebarToggle(window)), (is) => is);
        yield* wire.release;
        yield* settled(wire.answered, (answered) => answered === 1);
        yield* settled(focusIsOn(title), (is) => is);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "start an automation that declares no payload and one with optional fields as they are, from the page or from the execution in use, and open the page of one that needs a payload even when another tab covers it",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Automations");
        const row = (name: string) => sidebar(window).getByRole("button", { name });
        yield* promise(() => row("cleanup").click());
        yield* promise(() => page.getByRole("heading", { name: "cleanup" }).waitFor());
        yield* press(window, mod("n"));
        yield* promise(() => page.getByRole("button", { name: "Stop" }).waitFor());
        yield* settled(startedOf(script, cleanup), (n) => n === 1);
        yield* press(window, mod("n"));
        yield* settled(startedOf(script, cleanup), (n) => n === 2);
        expect(yield* startedOf(script, release)).toBe(0);

        yield* promise(() => row("nightly-tests").click());
        yield* promise(() => page.getByRole("heading", { name: "nightly-tests" }).waitFor());
        yield* press(window, mod("n"));
        yield* promise(() => page.getByRole("button", { name: "Stop" }).waitFor());
        yield* settled(startedOf(script, nightly), (n) => n === 1);

        yield* promise(() => row("release").click());
        const heading = page.getByRole("heading", { name: "release" });
        yield* promise(() => heading.waitFor());
        yield* openFromMenu(window, 0, "Sessions");
        yield* settled(
          promise(() => heading.isVisible()),
          (visible) => !visible,
        );
        yield* press(window, mod("n"));
        yield* promise(() => heading.waitFor());
        expect(yield* startedOf(script, release)).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open the execution as the Start button does, beside the page and not over it, when the focus is in a conversation in another Panel",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Automations");
        yield* promise(() =>
          sidebar(window).getByRole("button", { name: "nightly-tests" }).click(),
        );
        yield* promise(() => page.getByRole("heading", { name: "nightly-tests" }).waitFor());
        yield* openFromMenu(window, 0, "New session");
        yield* settled(panels(window), (shown) => shown[0]?.length === 2);
        const right = yield* contentOf(window, 0);
        yield* drag(window, panel(window, 0).getByRole("tab").last(), {
          x: right.x + right.width - 20,
          y: right.y + right.height / 2,
        });
        yield* settled(panels(window), (shown) => shown.length === 2);
        const before = yield* panels(window);
        yield* press(window, mod("n"));
        yield* settled(startedOf(script, nightly), (n) => n === 1);
        yield* settled(panels(window), (shown) => shown.flat().length === before.flat().length + 1);
        yield* settled(panels(window), (shown) =>
          (shown[1]?.[1] ?? "").startsWith("nightly-tests, Started"),
        );
        const [pageIn, runIn] = yield* panels(window);
        expect(pageIn).toStrictEqual(["nightly-tests *"]);
        expect(runIn?.[0]).toBe("New session");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open a new session without a workspace on Mod+N while none is open, show no failure, and go on taking keys",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations("", {}, false);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).section.waitFor());
        expect(
          yield* promise(() => window.page.locator("p[role=status]").first().innerText()),
        ).toBe("");
        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "false");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leave no menu open behind a shortcut, and take no plain key typed in the field that renames a Space",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations("", {}, true);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        const menuOpen = promise(() =>
          page.locator(".pico-menu").evaluate((menu) => menu.matches(":popover-open")),
        );
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        const chip = page.getByRole("button", { name: "Space 1", exact: true });

        yield* promise(() => chip.click({ button: "right" }));
        yield* settled(menuOpen, (is) => is);
        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "false");
        expect(yield* menuOpen).toBe(false);

        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "true");
        yield* promise(() => chip.click({ button: "right" }));
        yield* settled(menuOpen, (is) => is);
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).section.waitFor());
        expect(yield* menuOpen).toBe(false);

        yield* promise(() => chip.dblclick());
        yield* promise(() => page.keyboard.type("nb/"));
        expect(yield* promise(() => page.locator("input:focus").inputValue())).toBe("nb/");
        expect(yield* promise(() => keysList(window).count())).toBe(0);
        expect(yield* pressed(window)).toBe("true");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "follow a user's plugin that moves the new-session key, skip one that binds Mod+B again with a warning that names it, ignore a key whose command no plugin offers, and list no key of a plugin that is off",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(
          '[plugins."@usepico/automation-ui"]\nenabled = false\n',
          {
            keys: keysPlugin(
              "keys",
              "final",
              `(all) => [...all.map((each) => each.command === "pico/workspaces-ui/new-session" ? { ...each, key: "Mod+Shift+N" } : each.command === "pico/conversation-ui/focus-message" ? { ...each, key: "Mod+Shift+L" } : each), { key: "Mod+J", command: "me/gone/nothing" }]`,
            ),
            greedy: keysPlugin(
              "greedy",
              "extend",
              `(all) => [...all, { key: "Mod+B", command: "me/greedy/anything" }]`,
            ),
          },
        );
        const window = yield* launch(home.home, yield* tempDir);
        const { page } = window;
        const logged: Array<string> = [];
        page.on("console", (message) => logged.push(message.text()));
        yield* promise(() => page.reload());
        yield* promise(() => keysButton(window).waitFor());
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* settled(
          Effect.sync(() => logged.join("\n")),
          (text) => text.includes("me/greedy") && text.includes("Mod+B"),
        );

        yield* press(window, mod("n"));
        yield* promise(() => page.waitForTimeout(500));
        expect(yield* promise(() => newPage(window).section.count())).toBe(0);
        yield* press(window, mod("Shift+n"));
        yield* promise(() => newPage(window).section.waitFor());

        yield* promise(() => sidebarToggle(window).focus());
        yield* press(window, mod("l"));
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* focused(window)).toBe("button Toggle sidebar");
        yield* press(window, mod("Shift+l"));
        yield* settled(focused(window), (now) => now === "textbox Message");

        yield* press(window, mod("b"));
        yield* settled(pressed(window), (is) => is === "false");
        expect(yield* leftToBrowser(window, "j")).toBe(true);

        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        const groups = yield* groupsIn(window);
        expect(groups.flat().join("\n")).toContain("New session");
        expect(groups.flat().join("\n")).toMatch(/New session(⇧⌘N|Ctrl\+Shift\+N)/u);
        expect(groups.flat().join("\n")).toMatch(/Focus message field(⇧⌘L|Ctrl\+Shift\+L)/u);
        expect(groups.flat().join("\n")).not.toContain("me/gone");
        expect(groups.flat().join("\n")).not.toContain("Start automation");
        expect(groups.map(([heading]) => heading)).toStrictEqual([
          "Everywhere",
          "Sessions sidebar showing now",
        ]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open Settings with Mod+, from the message field without typing a comma, and show the one Settings tab again from the session's tab",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations();
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* press(window, mod("l"));
        yield* settled(focused(window), (now) => now === "textbox Message");
        yield* promise(() => page.keyboard.type("harbor"));

        yield* press(window, mod(","));
        yield* settled(panels(window), (shown) => shown[0]?.at(-1) === "Settings *");
        expect(yield* panels(window)).toStrictEqual([["harbor", "Settings *"]]);

        yield* promise(() => tabHeader(window, "harbor").click());
        yield* settled(panels(window), (shown) => shown[0]?.includes("harbor *") === true);
        expect(yield* fieldValue(message(window))).toBe("harbor");
        yield* press(window, mod(","));
        yield* settled(panels(window), (shown) => shown[0]?.at(-1) === "Settings *");
        expect(yield* panels(window)).toStrictEqual([["harbor", "Settings *"]]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "leave the window without shortcuts and without the keyboard button when pico/keys-ui is off",
    () =>
      Effect.gen(function* () {
        const off = yield* homeWithAutomations('[plugins."@usepico/keys-ui"]\nenabled = false\n');
        const window = yield* launch(off.home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* settled(pressed(window), (is) => is === "true");
        yield* press(window, mod("b"));
        yield* promise(() => window.page.waitForTimeout(300));
        expect(yield* pressed(window)).toBe("true");
        expect(yield* promise(() => keysButton(window).count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );
});
