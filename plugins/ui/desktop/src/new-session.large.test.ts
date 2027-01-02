import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { a, attach, kept, open } from "../test/drafts.ts";
import { BuiltApp, quit } from "../test/electron.ts";
import {
  boxOf,
  chosen,
  click,
  contentOf,
  drag,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  showsPanels,
  spaces,
  tabIn,
} from "../test/layout-window.ts";
import {
  chooseModel,
  chooseWorkspace,
  focusedName,
  newPage,
  openDraft,
  pickModel,
  pressNew,
  rowsOf,
  sessionsOf,
  shownDraft,
  showsDraft,
  showSidebarTree,
  treeShown,
  twoWorkspacesWith,
} from "../test/new-session.ts";
import { newSessionPlugins } from "../test/plugin-lists.ts";
import { workspacesOf } from "../test/new-workspace.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a new session in the desktop window", (it) => {
  it.effect(
    "is a draft with its own text, images, model and workspace until it is sent, one of as many as the user starts, each a row under its workspace, and all are there after a quit",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(newSessionPlugins);
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* settled(focusedName(window), (name) => name === "Message");
        yield* promise(() =>
          newPage(window)
            .section.getByRole("heading", { name: "What should we do in demo?" })
            .waitFor(),
        );
        yield* pressNew(window);
        yield* settled(kept(window), ({ drafts }) => drafts.length === 1);
        expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site"]]);
        yield* promise(() => window.page.keyboard.type("first draft"));
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "first draft Draft");
        yield* chooseModel(window, "opus-5-5");

        yield* pressNew(window);
        yield* settled(shownDraft(window), ([text]) => text === "");
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "1 image Draft");
        yield* promise(() => newPage(window).field.fill("second draft"));
        yield* settled(rowsOf(window), ([demo]) => demo?.[1] === "second draft Draft");
        expect(yield* rowsOf(window)).toStrictEqual([
          ["demo", "second draft Draft", "first draft Draft"],
          ["site"],
        ]);

        yield* openDraft(window, "first draft");
        yield* settled(shownDraft(window), ([text]) => text === "first draft");
        yield* chooseModel(window, "sonnet-5");
        yield* chooseWorkspace(window, "site");
        yield* settled(rowsOf(window), ([, site]) => site?.[1] === "first draft Draft");
        yield* openDraft(window, "second draft");
        const second = ["second draft", "Claude Opus 5.5 · Low", "demo", 1];
        yield* showsDraft(window, second);
        yield* openDraft(window, "first draft");
        const first = ["first draft", "Claude Sonnet 5 · Low", "site", 0];
        yield* showsDraft(window, first);

        yield* quit(window);
        const next = yield* launch(home.home, userData);
        yield* treeShown(next);
        yield* showsDraft(next, first);
        yield* openDraft(next, "second draft");
        yield* showsDraft(next, second);
        expect(yield* sessionsOf(home.home)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes the place of a conversation, is empty again after a reload and in the Space or Panel its tab moves to, and is gone once no tab shows it, also when the user cleared its text",
    () =>
      Effect.gen(function* () {
        const { home, script, demo } = yield* twoWorkspacesWith(newSessionPlugins);
        yield* script("pico/loop/create", {
          id: a,
          cwd: home.dir,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace: demo, session: a });
        const userData = yield* tempDir;
        const window = yield* launch(home.home, userData);
        yield* showSidebarTree(window);
        yield* open(window, a);
        yield* pressNew(window);
        yield* showsPanels(window, [["New session *"]]);
        yield* settled(kept(window), ({ drafts }) => drafts.length === 1);
        const drafts = yield* kept(window);
        expect((yield* rowsOf(window))[0]).toStrictEqual(["demo", "New session"]);

        const page = newPage(window);
        yield* Effect.sleep("300 millis");
        yield* promise(() => window.page.reload());
        yield* promise(() => page.heading.waitFor());
        const title = "New session";
        const strip = window.page.getByRole("button", { name: "New Space", exact: true });
        const add = yield* boxOf(strip);
        yield* drag(window, tabIn(window, title), { x: add.x + 8, y: add.y + 8 });
        yield* settled(spaces(window), (all) => all.length === 2);
        yield* openFromMenu(window, "Phones");
        const content = yield* contentOf(window);
        yield* drag(window, tabIn(window, title), {
          x: content.x + content.width - 20,
          y: content.y + content.height / 2,
        });
        yield* settled(panels(window), (all) => all.length === 2);
        yield* promise(() => page.heading.waitFor());
        expect(yield* kept(window)).toStrictEqual(drafts);

        yield* promise(() => page.field.fill("thinking"));
        yield* promise(() => page.field.fill(""));
        yield* click(window.page.locator(".pico-space-dock:not([hidden])"), `Close ${title}`);
        yield* settled(kept(window), (all) => all.drafts.length === 0);

        yield* promise(() =>
          window.page.getByRole("button", { name: "Space 2", exact: true }).hover(),
        );
        yield* click(window.page.locator("body"), "Close Space 2");
        yield* pressNew(window);
        yield* promise(() => page.field.fill("cleared"));
        yield* settled(rowsOf(window), ([rows]) => rows?.[1] === "cleared Draft");
        yield* promise(() => page.field.fill(""));
        yield* open(window, a);
        yield* settled(kept(window), (all) => all.drafts.length === 0);
        expect((yield* rowsOf(window))[0]).toStrictEqual(["demo", "New session"]);
        yield* quit(window);
        const next = yield* launch(home.home, userData);
        yield* treeShown(next);
        yield* settled(rowsOf(next), ([rows]) => rows?.length === 2);
        expect((yield* rowsOf(next))[0]).toStrictEqual(["demo", "New session"]);
        expect(yield* kept(next)).toStrictEqual({ drafts: [], images: [] });
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is as the user left it when the app quits right after a model, a workspace, a discard or an Undo, and the next one starts with the model chosen last",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(newSessionPlugins);
        const userData = yield* tempDir;
        const png = yield* drawn(quarters(640, 400));
        let window = yield* launch(home.home, userData);
        const quitAndLaunch = Effect.gen(function* () {
          yield* quit(window);
          window = yield* launch(home.home, userData);
          yield* treeShown(window);
        });
        const inTree = (name: string) =>
          promise(() =>
            window.page
              .getByRole("navigation", { name: "Sessions" })
              .getByRole("button", { name })
              .click(),
          );
        yield* showSidebarTree(window);
        for (const [search, model] of [
          ["opus-5-5", "Claude Opus 5.5 · Low"],
          ["sonnet-5", "Claude Sonnet 5 · Low"],
          ["opus-5-5", "Claude Opus 5.5 · Low"],
        ] as const) {
          yield* pressNew(window);
          yield* promise(() => newPage(window).field.fill("a draft"));
          yield* attach(window, "shelf.png", png);
          yield* settled(kept(window), ({ images }) => images.length === 1);

          yield* pickModel(window, search);
          yield* quitAndLaunch;
          yield* showsDraft(window, ["a draft", model, "demo", 1]);

          yield* chooseWorkspace(window, "site");
          yield* quitAndLaunch;
          yield* showsDraft(window, ["a draft", model, "site", 1]);

          yield* inTree("Discard draft a draft");
          yield* inTree("Undo");
          yield* quitAndLaunch;
          yield* showsDraft(window, ["a draft", model, "site", 1]);

          yield* inTree("Discard draft a draft");
          yield* quitAndLaunch;
          expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site"]]);
          expect(yield* kept(window)).toStrictEqual({ drafts: [], images: [] });

          yield* pressNew(window);
          yield* settled(shownDraft(window), ([, shown]) => shown === model);
        }
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "is kept without a workspace across a quit, with its text, in a group called No workspace, and can be discarded and restored",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", newSessionPlugins);
        yield* startDaemon(home);
        const userData = yield* tempDir;
        let window = yield* launch(home.home, userData);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* promise(() => newPage(window).field.fill("a draft"));
        yield* settled(rowsOf(window), (rows) => rows.length === 1);
        expect(yield* rowsOf(window)).toStrictEqual([["No workspace", "a draft Draft"]]);
        yield* quit(window);
        window = yield* launch(home.home, userData);
        yield* treeShown(window);
        expect(yield* rowsOf(window)).toStrictEqual([["No workspace", "a draft Draft"]]);
        const inTree = (name: string) =>
          promise(() =>
            window.page
              .getByRole("navigation", { name: "Sessions" })
              .getByRole("button", { name })
              .click(),
          );
        yield* inTree("Discard draft a draft");
        yield* settled(rowsOf(window), (rows) => rows.length === 0);
        yield* inTree("Undo");
        yield* settled(rowsOf(window), (rows) => rows.length === 1);
        yield* promise(() =>
          window.page
            .getByRole("navigation", { name: "Sessions" })
            .getByTestId("workspaces-ui/session-opener")
            .click(),
        );
        yield* showsDraft(window, ["a draft", "Select model", "Choose a workspace", 0]);
        expect(yield* workspacesOf(home.home)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is offered while there is no workspace, in the tree and in the + menu, and opens a page that asks for the workspace at its first send",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", newSessionPlugins);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        const errors: Array<string> = [];
        window.page.on("pageerror", (error) => errors.push(error.message));
        yield* showSidebarTree(window);
        const tree = window.page.getByRole("navigation", { name: "Sessions" });
        yield* promise(() => tree.getByRole("button", { name: "New session" }).waitFor());
        yield* promise(() => tree.getByRole("button", { name: "Group sessions" }).waitFor());
        yield* promise(() => tree.getByText("No sessions yet").waitFor());
        expect(
          yield* promise(() =>
            tree
              .getByRole("button")
              .evaluateAll((buttons) =>
                buttons.map((each) => each.getAttribute("aria-label") ?? each.textContent),
              ),
          ),
        ).toStrictEqual(["New session", "Group sessions"]);
        yield* pressNew(window);
        yield* promise(() =>
          newPage(window).section.getByRole("heading", { name: "What should we do?" }).waitFor(),
        );
        expect(yield* promise(() => newPage(window).workspace.innerText())).toBe(
          "Choose a workspace",
        );
        expect(yield* workspacesOf(home.home)).toStrictEqual([]);
        yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
        yield* promise(() => chosen(window, "New session", "command").waitFor());
        expect(errors).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
