import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { kept, project, run } from "../test/drafts.ts";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  chooseModel,
  chooseWorkspace,
  newPage,
  pressNew,
  send,
  showSidebarTree,
  started,
  twoWorkspaces,
  typeMessage,
} from "../test/new-session.ts";
import {
  boxOf,
  launch,
  layoutOf,
  newSpace,
  openFromMenu,
  onlyPanel,
  panels,
  promise,
  resize,
  settled,
  shownIn,
  showsPanels,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { FirstParty, replyTo } from "../test/pico.ts";

const rightClick = (window: Window, target: Locator) =>
  promise(() => target.click({ button: "right" }));

// Reads until the value is the expected one: a slow runner shows the effect of an action later.
const becomes = <A>(read: Effect.Effect<A>, expected: A) =>
  settled(read, (value) => JSON.stringify(value) === JSON.stringify(expected));

const items = ({ page }: Window) => page.getByTestId("ui-page/menu").getByRole("menuitem");

const menuOf = (window: Window) =>
  promise(() => window.page.getByTestId("ui-page/menu").locator("button, p").allInnerTexts());

const disabledIn = (window: Window) =>
  promise(() => items(window).and(window.page.locator('[aria-disabled="true"]')).allInnerTexts());

const activeName = ({ page }: Window) =>
  promise(() => page.evaluate(() => document.activeElement?.getAttribute("aria-label") ?? null));

const widthOf = (window: Window) =>
  promise(() => onlyPanel(window).evaluate((each) => each.getBoundingClientRect().width));

// The composer's form, read once its Send button shows: a slow runner shows the page later.
const formBox = (scope: Locator) =>
  promise(async () => {
    const form = scope.getByTestId("composer-ui/form").filter({ visible: true });
    await form.getByRole("button", { name: "Send" }).waitFor();
    return form.boundingBox();
  });

const covers = (
  notice: { x: number; y: number; width: number; height: number },
  box: { x: number; y: number; width: number; height: number } | null,
) =>
  box !== null &&
  box.x < notice.x + notice.width &&
  notice.x < box.x + box.width &&
  box.y < notice.y + notice.height &&
  notice.y < box.y + box.height;

const choose = (window: Window, name: string) =>
  promise(() => items(window).getByText(name, { exact: true }).click());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("tab and Space menus of the desktop window", (it) => {
  it.effect(
    "closes a tab with the middle button without activating it, offers Close, Close others, Split right, Reopen closed tab and Move to on right click, and keeps off items off",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        for (const feature of ["Phones", "Sessions", "New session"])
          yield* openFromMenu(window, feature);
        yield* showsPanels(window, [["Phones", "Sessions", "New session *"]]);

        yield* promise(() => tabIn(window, "Phones").click({ button: "middle" }));
        yield* showsPanels(window, [["Sessions", "New session *"]]);

        yield* rightClick(window, tabIn(window, "Sessions"));
        yield* becomes(menuOf(window), [
          "Close",
          "Close others",
          "Split right",
          "Reopen closed tab",
          "Move to",
          "New Space",
        ]);
        yield* choose(window, "Reopen closed tab");
        yield* showsPanels(window, [["Phones *", "Sessions", "New session"]]);
        yield* rightClick(window, tabIn(window, "Sessions"));
        yield* becomes(disabledIn(window), ["Reopen closed tab"]);
        yield* promise(() => window.page.keyboard.press("Escape"));

        yield* resize(window, 560, 640);
        yield* settled(widthOf(window), (width) => width < 568);
        yield* rightClick(window, tabIn(window, "Sessions"));
        yield* becomes(disabledIn(window), ["Split right", "Reopen closed tab"]);
        yield* promise(() => items(window).getByText("Split right").click({ force: true }));
        for (const key of ["Home", "ArrowDown", "ArrowDown", "Enter"])
          yield* promise(() => window.page.keyboard.press(key));
        yield* becomes(
          Effect.map(menuOf(window), (each) => each.length),
          6,
        );
        yield* showsPanels(window, [["Phones *", "Sessions", "New session"]]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* becomes(
          promise(() => window.page.getByTestId("ui-page/menu").isVisible()),
          false,
        );
        yield* resize(window, 1024, 640);
        yield* settled(widthOf(window), (width) => width >= 568);

        const sessions = tabIn(window, "Sessions");
        yield* promise(() => sessions.focus());
        yield* promise(() => window.page.keyboard.press("Shift+F10"));
        yield* becomes(
          Effect.map(menuOf(window), (each) => each.length),
          6,
        );
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* settled(activeName(window), (name) => name === "Sessions");
        yield* promise(() => window.page.keyboard.press("ContextMenu"));
        yield* choose(window, "Split right");
        yield* showsPanels(window, [["Phones *", "New session"], ["Sessions *"]]);

        const content = yield* shownIn(window, panelWith(window, "Sessions"));
        yield* promise(() => content.evaluate((each) => Object.assign(each, { marked: true })));
        yield* rightClick(window, tabIn(window, "Sessions"));
        yield* choose(window, "New Space");
        yield* settled(spaces(window), (each) => each.length === 2);
        yield* becomes(spaces(window), ["Space 1", "Space 2 *"]);
        yield* showsPanels(window, [["Sessions *"]]);
        expect(
          yield* promise(() =>
            window.page
              .locator(".pico-tab")
              .evaluateAll((all) => all.some((each) => "marked" in each)),
          ),
        ).toBe(true);

        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).click(),
        );
        yield* showsPanels(window, [["Phones *", "New session"], []]);
        yield* rightClick(window, tabIn(window, "Phones"));
        yield* choose(window, "Close others");
        yield* showsPanels(window, [["Phones *"], []]);
        yield* rightClick(window, tabIn(window, "Phones"));
        yield* becomes(disabledIn(window), ["Close others", "Split right"]);
        yield* choose(window, "Reopen closed tab");
        yield* showsPanels(window, [["Phones", "New session *"], []]);
      }).pipe(Effect.scoped),
    170_000,
  );

  it.effect(
    "renames a Space by double click, the menu or the keyboard, keeps the name over a restart, and reopens a closed Space from its notice with its Panels, sizes and tabs",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const userData = yield* tempDir;
        const first = yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(home.home, userData);
            yield* settled(panels(window), (shown) => shown.length === 1);
            for (const feature of ["Phones", "Sessions", "New session"])
              yield* openFromMenu(window, feature);
            yield* rightClick(window, tabIn(window, "Sessions"));
            yield* choose(window, "Split right");
            yield* showsPanels(window, [["Phones", "New session *"], ["Sessions *"]]);

            const chip = window.page.getByRole("button", { name: "Space 1", exact: true });
            const field = window.page.getByRole("textbox", { name: "Space name" });
            yield* promise(() => chip.dblclick());
            yield* promise(() => field.waitFor());
            expect(
              yield* promise(() =>
                field.evaluate((input: HTMLInputElement) => [
                  input.selectionStart,
                  input.selectionEnd === input.value.length,
                  input.maxLength,
                ]),
              ),
            ).toStrictEqual([0, true, 40]);
            yield* promise(() => window.page.keyboard.type("Nope"));
            yield* promise(() => window.page.keyboard.press("Escape"));
            yield* becomes(spaces(window), ["Space 1 *"]);
            yield* settled(activeName(window), (name) => name === null || name === undefined);
            yield* promise(() => chip.dblclick());
            yield* promise(() => window.page.keyboard.press("Backspace"));
            yield* promise(() => window.page.keyboard.press("Enter"));
            yield* becomes(spaces(window), ["Space 1 *"]);

            yield* promise(() => chip.click({ button: "right" }));
            yield* becomes(menuOf(window), ["Rename", "Close"]);
            yield* becomes(disabledIn(window), ["Close"]);
            yield* choose(window, "Rename");
            yield* promise(() => window.page.keyboard.type("  Release work  "));
            yield* promise(() => window.page.keyboard.press("Enter"));
            yield* becomes(spaces(window), ["Release work *"]);

            yield* newSpace(window);
            yield* settled(spaces(window), (each) => each.length === 2);
            yield* becomes(spaces(window), ["Release work", "Space 1 *"]);
            yield* openFromMenu(window, "New session");
            yield* promise(() => newPage(window).field.fill("hello"));
            yield* promise(() =>
              window.page.getByRole("button", { name: "Release work", exact: true }).click(),
            );
            yield* showsPanels(window, [["Phones", "New session *"], ["Sessions *"]]);
            const before = yield* layoutOf(window);

            yield* promise(() =>
              window.page.getByRole("button", { name: "Space 1", exact: true }).click(),
            );
            const form = yield* formBox(newPage(window).section);
            expect(form).not.toBeNull();
            yield* promise(() =>
              window.page
                .getByRole("button", { name: "Release work", exact: true })
                .click({ button: "middle" }),
            );
            const notice = window.page
              .getByRole("status")
              .filter({ hasText: "Closed Release work" });
            yield* promise(() => notice.waitFor());
            const covered = yield* boxOf(notice);
            expect(covers(covered, form)).toBe(false);
            yield* becomes(spaces(window), ["Space 1 *"]);
            yield* promise(() => notice.getByRole("button", { name: "Reopen" }).click());
            yield* settled(spaces(window), (each) => each.length === 2);
            yield* becomes(spaces(window), ["Release work *", "Space 1"]);
            yield* showsPanels(window, [["Phones", "New session *"], ["Sessions *"]]);
            expect((yield* layoutOf(window)).find(({ shown }) => shown)?.panels).toStrictEqual(
              before.find(({ shown }) => shown)?.panels,
            );
            yield* becomes(
              promise(() => notice.isVisible()),
              false,
            );

            yield* newSpace(window);
            yield* settled(spaces(window), (each) => each.length === 3);
            yield* becomes(spaces(window), ["Release work", "Space 1", "Space 2 *"]);
            yield* Effect.sleep("1500 millis");
            return yield* layoutOf(window);
          }),
        );
        const window = yield* launch(home.home, userData);
        yield* settled(spaces(window), (each) => each.length === 3);
        yield* becomes(spaces(window), ["Release work", "Space 1", "Space 2 *"]);
        expect(first.map(({ title }) => title)).toStrictEqual([
          "Release work",
          "Space 1",
          "Space 2",
        ]);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Release work", exact: true }).click(),
        );
        yield* showsPanels(window, [["Phones", "New session *"], ["Sessions *"]]);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).focus(),
        );
        yield* promise(() => window.page.keyboard.press("Shift+F10"));
        yield* becomes(menuOf(window), ["Rename", "Close"]);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* settled(
          promise(() => window.page.evaluate(() => document.activeElement?.textContent ?? "")),
          (text) => text === "Space 1",
        );
      }).pipe(Effect.scoped),
    170_000,
  );

  it.effect(
    "reopens a closed tab that showed an empty new session as the new session page again, with the same draft",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "Phones");
        yield* openFromMenu(window, "New session");
        yield* promise(() => newPage(window).field.waitFor());
        const draft = (yield* kept(window)).drafts;
        expect(draft).toHaveLength(1);

        yield* promise(() => tabIn(window, "New session").click({ button: "middle" }));
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);
        yield* rightClick(window, tabIn(window, "Phones"));
        yield* choose(window, "Reopen closed tab");
        yield* promise(() => newPage(window).field.waitFor());
        yield* becomes(
          Effect.map(kept(window), (each) => each.drafts),
          draft,
        );
        yield* showsPanels(window, [["Phones", "New session *"]]);
      }).pipe(Effect.scoped),
    170_000,
  );

  it.effect(
    "leaves the rename field by one click on another chip, and closes a tab or a Space by a middle click on its x",
    () =>
      Effect.gen(function* () {
        const { home } = yield* project();
        const window = yield* launch(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, "Phones");
        yield* openFromMenu(window, "Sessions");
        yield* newSpace(window);
        yield* settled(spaces(window), (each) => each.length === 2);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).dblclick(),
        );
        yield* promise(() => window.page.keyboard.type("Harbor"));
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 2", exact: true }).click(),
        );
        yield* becomes(spaces(window), ["Harbor", "Space 2 *"]);

        yield* promise(() =>
          window.page.getByRole("button", { name: "Harbor", exact: true }).click(),
        );
        yield* promise(() =>
          tabIn(window, "Sessions")
            .getByRole("button", { name: /^Close/u })
            .locator("svg")
            .click({ button: "middle" }),
        );
        yield* showsPanels(window, [["Phones *"]]);
        yield* promise(() =>
          window.page
            .getByRole("button", { name: "Close Space 2" })
            .locator("svg")
            .click({ button: "middle", force: true }),
        );
        yield* becomes(spaces(window), ["Harbor *"]);

        for (const feature of ["Sessions", "Plugins", "Automations", "Settings"])
          yield* openFromMenu(window, feature);
        yield* resize(window, 200, 800);
        const dropdown = window.page.locator(".dv-tabs-overflow-dropdown-default");
        const rows = window.page.locator(".dv-tabs-overflow-container .dv-tab");
        const shownTabs = () => Effect.map(panels(window), (shown) => shown[0]?.length);
        yield* promise(() => dropdown.click());
        yield* becomes(shownTabs(), 5);
        yield* promise(() => rows.filter({ hasText: "Plugins" }).click({ button: "middle" }));
        yield* settled(shownTabs(), (count) => count === 4);
        yield* becomes(
          promise(() => rows.count()),
          0,
        );
        yield* promise(() => dropdown.click());
        yield* promise(() => rows.filter({ hasText: "Automations" }).click({ button: "right" }));
        yield* choose(window, "Close");
        yield* settled(shownTabs(), (count) => count === 3);
        yield* becomes(
          promise(() => rows.count()),
          0,
        );
      }).pipe(Effect.scoped),
    170_000,
  );

  it.effect(
    "reopens a Space whose new session was sent from another Space meanwhile as the conversation, and begins no draft",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const userData = yield* tempDir;
        yield* Effect.scoped(
          Effect.gen(function* () {
            const window = yield* launch(home.home, userData);
            yield* settled(panels(window), (shown) => shown.length === 1);
            yield* openFromMenu(window, "Phones");
            yield* newSpace(window);
            yield* settled(spaces(window), (each) => each.length === 2);
            yield* showSidebarTree(window);
            yield* pressNew(window);
            const [draft] = (yield* kept(window)).drafts;
            expect(draft).toBeDefined();
            // The window gives one blank draft to a tab of each Space only through a layout it restores.
            yield* run(
              window,
              `UPDATE effect_key_value_store SET value = CAST(replace(CAST(value AS TEXT), '"feature":"pico/relay-ui/phones","props":{}', '"feature":"pico/conversation-ui/conversation","props":{"session":"${String(draft)}"}') AS BLOB) WHERE id LIKE '%/pico/ui/layout'`,
            );
            yield* Effect.sleep("1500 millis");
          }),
        );
        const window = yield* launch(home.home, userData);
        yield* settled(spaces(window), (each) => each.length === 2);
        const [draft] = (yield* kept(window)).drafts;
        expect(draft).toBeDefined();
        yield* promise(() =>
          window.page
            .getByRole("button", { name: "Space 1", exact: true })
            .click({ button: "middle" }),
        );
        yield* settled(spaces(window), (each) => each.length === 1);

        yield* typeMessage(window, "hello");
        yield* chooseModel(window, "sonnet-5");
        yield* chooseWorkspace(window, "site");
        yield* send(window);
        yield* promise(() => started(window).getByText(replyTo("hello")).waitFor());
        yield* settled(kept(window), ({ drafts }) => drafts.length === 0);

        // The notice has gone by now on a slow machine, so the tab's menu reopens the Space.
        yield* rightClick(window, onlyPanel(window).getByRole("tab"));
        yield* choose(window, "Reopen closed Space");
        yield* settled(spaces(window), (each) => each.length === 2);
        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 1", exact: true }).click(),
        );
        yield* becomes(spaces(window), ["Space 1 *", "Space 2"]);
        yield* promise(() =>
          started(window).getByText(replyTo("hello")).locator("visible=true").waitFor(),
        );
        yield* Effect.sleep("1 second");
        expect((yield* kept(window)).drafts).toStrictEqual([]);
        expect(yield* promise(() => newPage(window).section.count())).toBe(0);

        // The left Panel of two shows the started conversation, whose composer is at the window's bottom.
        yield* resize(window, 1024, 680);
        yield* openFromMenu(window, "Phones");
        yield* rightClick(window, tabIn(window, "Phones"));
        yield* choose(window, "Split right");
        yield* settled(panels(window), (shown) => shown.length === 2);
        const form = yield* formBox(started(window).locator("visible=true"));
        expect(form).not.toBeNull();
        yield* promise(() =>
          window.page
            .getByRole("button", { name: "Space 2", exact: true })
            .click({ button: "middle" }),
        );
        const notice = window.page.getByRole("status").filter({ hasText: "Closed Space 2" });
        yield* promise(() => notice.waitFor());
        const covered = yield* boxOf(notice);
        expect(covers(covered, form)).toBe(false);
      }).pipe(Effect.scoped),
    170_000,
  );
});
