import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { a, b, conversation, kept, open } from "../test/drafts.ts";
import { BuiltApp, type Window } from "../test/electron.ts";
import {
  contentOf,
  drag,
  fieldValue,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  shownIn,
  showsPanels,
  tabIn,
} from "../test/layout-window.ts";
import {
  focusedName,
  newPage,
  newButton,
  rowsOf,
  sessionsOf,
  showSidebarTree,
  started,
  twoWorkspaces,
} from "../test/new-session.ts";
import { panelWith, panelWithout } from "../test/panel-with.ts";
import { FirstParty, replyTo } from "../test/pico.ts";

const title = "New session";
const phones = "Phones";

const withSessions = Effect.gen(function* () {
  const pico = yield* twoWorkspaces;
  for (const [id, workspace] of [
    [a, pico.demo],
    [b, pico.site],
  ] as const) {
    yield* pico.script("pico/loop/create", {
      id,
      cwd: pico.home.dir,
      model: { provider: "anthropic", model: "claude-fable-5" },
    });
    yield* pico.script("pico/workspaces/open", { workspace, session: id });
  }
  return pico;
});

const press = ({ page }: Window, ...keys: ReadonlyArray<string>) =>
  promise(async () => {
    for (const key of keys) await page.keyboard.press(key);
  });

// Which Panel the focus is in.
const focusedPanel = ({ page }: Window) =>
  promise(() =>
    page
      .locator(".dv-groupview:not(.dv-edge-group)")
      .evaluateAll((all) => all.findIndex((each) => each.classList.contains("dv-active-group"))),
  );

// Presses Tab until the element with the name has the focus.
const tabTo = (window: Window, wanted: RegExp) =>
  Effect.gen(function* () {
    for (let at = 0; at < 60; at++) {
      if (wanted.test(yield* focusedName(window))) return;
      yield* press(window, "Tab");
    }
    return yield* Effect.die(`Tab never reached ${wanted}`);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a new session among the Panels of the desktop window", (it) => {
  it.effect(
    "opens from a Panel's + as another tab there, in the workspace of the conversation there, and again only once the one there is no longer empty, whatever the other Panel shows",
    () =>
      Effect.gen(function* () {
        const { home } = yield* withSessions;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* open(window, a);
        yield* openFromMenu(window, phones);
        const content = yield* contentOf(window);
        yield* drag(window, tabIn(window, phones), {
          x: content.x + content.width - 20,
          y: content.y + content.height / 2,
        });
        yield* settled(panels(window), (all) => all.length === 2);
        const plus = Effect.andThen(
          openFromMenu(window, "New session", "command", panelWith(window, phones)),
          settled(focusedName(window), (name) => name === "Message"),
        );
        yield* plus;
        yield* open(window, b);
        yield* plus;
        const three = [[`${title} *`], [phones, title, `${title} *`]];
        yield* settled(panels(window), (all) => all[1]?.length === 3);
        yield* showsPanels(window, three);
        expect(yield* promise(() => conversation(window, a).section.count())).toBe(1);
        expect(yield* promise(() => conversation(window, b).section.count())).toBe(1);
        const right = yield* shownIn(window, panelWith(window, phones));
        yield* promise(() =>
          right.getByRole("heading", { name: "What should we do in site?" }).waitFor(),
        );
        yield* plus;
        yield* showsPanels(window, three);
        expect((yield* kept(window)).drafts).toHaveLength(1);

        yield* promise(() => window.page.keyboard.type("in the right"));
        yield* promise(() =>
          panelWithout(window, phones).getByRole("tab", { name: title, exact: true }).click(),
        );
        yield* settled(focusedPanel(window), (at) => at === 0);
        yield* promise(() => newButton(window).click());
        const left = yield* shownIn(window, panelWithout(window, phones));
        yield* promise(() => left.getByRole("heading").waitFor());
        yield* settled(kept(window), ({ drafts }) => drafts.length === 2);
        yield* plus;
        yield* settled(panels(window), (all) => all[1]?.length === 4);
        yield* showsPanels(window, [[`${title} *`], [phones, title, "in the right", `${title} *`]]);
        yield* settled(kept(window), ({ drafts }) => drafts.length === 3);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "opens beside the conversation in use at a click with Command or Control, as a draft in the tree does, and never twice nor in a third Panel",
    () =>
      Effect.gen(function* () {
        const { home } = yield* withSessions;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        const tree = window.page.getByRole("navigation", { name: "Sessions" });
        const named = (name: string) =>
          name === "New session" ? newButton(window) : tree.getByRole("button", { name });
        const modClick = (name: string) =>
          promise(() => named(name).click({ modifiers: ["ControlOrMeta"] }));
        const left = panelWith(window, "typed in a");
        const rightPanel = panelWithout(window, "typed in a");
        const shows = (panel: Locator, wanted: string) =>
          settled(
            Effect.flatMap(shownIn(window, panel), (tab) =>
              promise(() => tab.locator(`section[aria-label="${wanted}"]`).count()),
            ),
            (count) => count === 1,
          );
        const messageFocused = settled(focusedName(window), (name) => name === "Message");

        yield* open(window, a);
        yield* promise(() => conversation(window, a).field.fill("typed in a"));
        yield* modClick("New session");
        yield* settled(panels(window), (all) => all.length === 2);
        yield* showsPanels(window, [["typed in a *"], [`${title} *`]]);
        yield* shows(left, `Session ${a}`);
        yield* shows(rightPanel, "New session");
        yield* messageFocused;
        yield* modClick("New session");
        yield* messageFocused;
        yield* showsPanels(window, [["typed in a *"], [`${title} *`]]);
        expect((yield* kept(window)).drafts.filter((id) => id !== a)).toHaveLength(1);
        yield* promise(() => window.page.keyboard.type("a draft"));
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "a draft Draft");

        yield* open(window, b);
        yield* settled(panels(window), (all) => all.length === 2);
        yield* shows(rightPanel, `Session ${b}`);
        yield* promise(() => conversation(window, a).field.click());
        yield* settled(focusedPanel(window), (at) => at === 0);
        yield* modClick("a draft Draft");
        yield* settled(panels(window), (all) => all[1]?.length === 2);
        yield* shows(rightPanel, "New session");
        yield* promise(() => conversation(window, a).field.click());
        yield* settled(focusedPanel(window), (at) => at === 0);
        yield* modClick("New session");
        yield* settled(panels(window), (all) => all[1]?.length === 3);
        yield* messageFocused;
        const all = [["typed in a *"], [title, "a draft", `${title} *`]];
        yield* showsPanels(window, all);
        yield* modClick("a draft Draft");
        yield* settled(panels(window), ([, right]) => right?.[1] === "a draft *");
        yield* showsPanels(window, [["typed in a *"], [title, "a draft *", title]]);
        expect(yield* fieldValue(conversation(window, a).field)).toBe("typed in a");

        if (process.platform !== "darwin") return;
        const before = yield* rowsOf(window);
        for (const name of ["New session", "a draft Draft"])
          yield* promise(() => named(name).click({ modifiers: ["Control"] }));
        yield* Effect.sleep("300 millis");
        expect(yield* rowsOf(window)).toStrictEqual(before);
        expect((yield* panels(window)).flat()).toHaveLength(4);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "starts, is written, gets its model and workspace, is discarded, comes back and is sent with the keyboard alone, and the focus always has a place",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        const { page } = window;
        yield* promise(() => newButton(window).waitFor());
        yield* tabTo(window, /^New session$/u);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "Message");
        yield* promise(() => page.keyboard.type("hello"));
        // The chip appears once the model has loaded, and 60 Tabs in a shown window pass before that.
        yield* promise(() => page.locator("button", { hasText: /^Select model$/u }).waitFor());
        yield* tabTo(window, /^Select model$/u);
        yield* press(window, "Enter");
        yield* promise(() =>
          page.waitForFunction(
            () => document.querySelector('[data-testid="models-ui/option"]') !== null,
          ),
        );
        yield* promise(() => page.keyboard.type("claude-fable-5"));
        yield* press(window, "ArrowRight", "Enter");
        yield* settled(focusedName(window), (name) => name.startsWith("Model: Claude Fable 5"));
        yield* tabTo(window, /^Workspace: demo$/u);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "demo");
        yield* promise(() => page.keyboard.type("site"));
        yield* settled(focusedName(window), (name) => name === "site");
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "Workspace: site");
        yield* settled(rowsOf(window), ([, site]) => site?.[1] === "hello Draft");

        yield* tabTo(window, /^Discard draft hello$/u);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "Undo");
        const gone = page.locator('section[aria-label="New session"]');
        yield* promise(() => gone.getByText("This draft was discarded.").waitFor());
        yield* settled(rowsOf(window), ([, site]) => site?.length === 1);
        expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site"]]);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "hello Draft");
        yield* tabTo(window, /^Discard draft hello$/u);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "Undo");
        yield* promise(() => gone.getByText("This draft was discarded.").waitFor());
        // The tab has an Undo of its own, which leaves the person in the message field.
        yield* press(window, "Tab");
        yield* tabTo(window, /^Undo$/u);
        yield* press(window, "Enter");
        yield* settled(focusedName(window), (name) => name === "Message");
        expect(yield* fieldValue(newPage(window).field)).toBe("hello");
        yield* settled(
          promise(() => page.getByRole("navigation").getByText("Draft discarded").count()),
          (count) => count === 0,
        );
        yield* tabTo(window, /^Send$/u);
        yield* press(window, "Enter");
        yield* promise(() => started(window).getByText(replyTo("hello")).waitFor());
        expect(yield* sessionsOf(home.home)).toStrictEqual(["site | claude-fable-5 | hello +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
