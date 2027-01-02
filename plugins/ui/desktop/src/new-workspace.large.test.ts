import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Equal from "effect/Equal";
import * as Layer from "effect/Layer";
import { drawn, quarters } from "@usepico/images/testing";
import { tempDir } from "@usepico/kernel/testing";
import { attach } from "../test/drafts.ts";
import { droppingProxy } from "../test/dropping-proxy.ts";
import { BuiltApp } from "../test/electron.ts";
import { fieldValue, launch, promise, settled, statusOf } from "../test/layout-window.ts";
import {
  betweenPico,
  chooseModel,
  focusedName,
  hasSessions,
  newPage,
  pressNew,
  rowsOf,
  send,
  showsDraft,
  sessionsOf,
  showSidebarTree,
  twoWorkspacesWith,
} from "../test/new-session.ts";
import {
  alertsIn,
  burst,
  chooseFolder,
  fill,
  focusNow,
  folderDialogs,
  formIn,
  headingsSeen,
  openForm,
  typedFocus,
  typedIn,
  workspacesOf,
} from "../test/new-workspace.ts";
import { conversationPlugins } from "../test/plugin-lists.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("a new workspace in the desktop window", (it) => {
  it.effect(
    "takes a home without a workspace from its first send to its first message, asks for the workspace then, keeps what was typed when the user gives up, and names the workspace after the folder of the system's dialog until the user names it",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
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
        yield* chooseModel(window, "opus-5-5");
        yield* promise(() => newPage(window).field.fill("Read the README"));
        yield* send(window);
        yield* promise(() => window.page.getByRole("menuitem", { name: "New workspace…" }).click());
        yield* settled(typedFocus(window), (label) => label === "Name");
        yield* fill(window, { folder: "/typed/before" });
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => formIn(window).form.waitFor({ state: "hidden" }));
        expect(yield* workspacesOf(home.home)).toStrictEqual([]);
        expect(yield* sessionsOf(home.home)).toStrictEqual([]);
        expect(yield* fieldValue(newPage(window).field)).toBe("Read the README");

        yield* send(window);
        yield* promise(() => window.page.getByRole("menuitem", { name: "New workspace…" }).click());
        yield* settled(typedFocus(window), (label) => label === "Name");
        const demo = `${home.dir}/demo`;
        yield* chooseFolder(window, { folder: demo });
        yield* settled(typedIn(window), ([folder]) => folder === demo);
        expect(yield* typedIn(window)).toStrictEqual([demo, "demo"]);
        yield* chooseFolder(window, { folder: null });
        yield* settled(folderDialogs(window), (all) => all.length === 2);
        expect(yield* typedIn(window)).toStrictEqual([demo, "demo"]);
        yield* chooseFolder(window, { problem: "no GTK portal" });
        yield* settled(alertsIn(window), ([alert]) => alert !== undefined);
        expect(yield* alertsIn(window)).toStrictEqual([
          "The folder dialog could not open: no GTK portal. Type the path instead.",
        ]);
        expect(yield* typedIn(window)).toStrictEqual([demo, "demo"]);
        yield* promise(() => formIn(window).create.click());
        yield* hasSessions(home.home, ["demo | claude-opus-5-5 | Read the README +0"]);
        expect(yield* workspacesOf(home.home)).toStrictEqual([["demo", demo]]);
        yield* settled(rowsOf(window), (rows) => Equal.equals(rows, [["demo", "Read the README"]]));
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends a Windows path that the page cannot check against a platform to pico, which refuses it here with the rule that failed, and names the workspace after its last folder",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* openForm(window);
        const { create } = formIn(window);
        yield* fill(window, { folder: "C:\\Users\\me\\demo" });
        yield* settled(typedIn(window), ([, name]) => name === "demo");
        yield* promise(() => create.click());
        yield* settled(alertsIn(window), (alerts) => alerts.length === 1);
        const [refusal] = yield* alertsIn(window);
        expect(refusal).toMatch(
          /^The workspace could not be created: .*Expected an absolute path, such as \/Users\/me\/app\b(?! or)/u,
        );
        expect(yield* workspacesOf(home.home)).toStrictEqual([]);
        yield* fill(window, { folder: "demo" });
        yield* promise(() => create.click());
        yield* settled(
          alertsIn(window),
          ([alert]) => alert?.startsWith("Enter the full path") ?? false,
        );
        yield* fill(window, { folder: "/a/b\\c" });
        yield* settled(typedIn(window), ([, name]) => name === "b\\c");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "asks for the name first and then the folder, by eye and by Tab, and names the workspace after the folder until the user has typed a name",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* openForm(window);
        const { page } = window;
        const { form, name, folder } = formIn(window);
        const key = (...keys: ReadonlyArray<string>) =>
          Effect.forEach(keys, (each) => promise(() => page.keyboard.press(each)));
        yield* settled(typedFocus(window), (label) => label === "Name");
        const reached = Effect.gen(function* () {
          const seen = [yield* focusNow(window)];
          for (let nth = 0; nth < 4; nth += 1) {
            yield* key("Tab");
            seen.push(yield* focusNow(window));
          }
          return seen;
        });
        expect(yield* reached).toStrictEqual([
          "Name",
          "Folder (optional)",
          "Choose folder…",
          "Cancel",
          "Create",
        ]);
        const above = yield* promise(async () => [
          (await name.boundingBox())?.y,
          (await folder.boundingBox())?.y,
        ]);
        expect(above[0]).toBeLessThan(above[1] ?? 0);

        yield* chooseFolder(window, { folder: "/Users/me/app" });
        yield* settled(
          typedIn(window),
          ([path, text]) => path === "/Users/me/app" && text === "app",
        );
        expect(yield* typedIn(window)).toStrictEqual(["/Users/me/app", "app"]);

        yield* fill(window, { name: "harbor" });
        yield* chooseFolder(window, { folder: "/Users/me/site" });
        yield* settled(
          typedIn(window),
          ([path, text]) => path === "/Users/me/site" && text === "harbor",
        );
        expect(yield* typedIn(window)).toStrictEqual(["/Users/me/site", "harbor"]);

        yield* fill(window, { name: "" });
        yield* settled(typedIn(window), ([, text]) => text === "");
        yield* promise(() => page.waitForTimeout(300));
        expect(yield* typedIn(window)).toStrictEqual(["/Users/me/site", ""]);
        yield* chooseFolder(window, { folder: "/Users/me/app" });
        yield* settled(
          typedIn(window),
          ([path, text]) => path === "/Users/me/app" && text === "app",
        );
        expect(yield* typedIn(window)).toStrictEqual(["/Users/me/app", "app"]);

        yield* promise(async () => {
          await name.fill("");
          await folder.fill("app");
          await name.fill("");
        });
        yield* promise(() => formIn(window).create.click());
        yield* settled(alertsIn(window), (alerts) => alerts.length === 2);
        expect(yield* alertsIn(window)).toStrictEqual([
          "Enter a name.",
          "Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.",
        ]);
        yield* settled(focusNow(window), (now) => now === "Name");
        yield* fill(window, { name: "harbor" });
        yield* promise(() => formIn(window).create.click());
        yield* settled(focusNow(window), (now) => now === "Folder (optional)");
        yield* settled(alertsIn(window), (alerts) => alerts.length === 1);
        expect(yield* alertsIn(window)).toStrictEqual([
          "Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.",
        ]);
        yield* fill(window, { folder: "" });
        yield* key("Enter");
        yield* promise(() => form.waitFor({ state: "hidden" }));
        expect(yield* workspacesOf(home.home)).toStrictEqual([["harbor"]]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes the draft of the page whose menu it was made from, with its text, images and model, by the keyboard alone, and leaves the draft as it was when the user gives up",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(conversationPlugins);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "opus-5-5");
        yield* promise(() => newPage(window).field.fill("keep me"));
        yield* attach(window, "shelf.png", yield* drawn(quarters(640, 400)));
        const inDemo = ["keep me", "Claude Opus 5.5 · Low", "demo", 1];
        yield* showsDraft(window, inDemo);
        const press = (...keys: ReadonlyArray<string>) =>
          Effect.forEach(keys, (key) => promise(() => window.page.keyboard.press(key)));
        const focused = (name: string) => settled(focusedName(window), (now) => now === name);

        yield* promise(() => newPage(window).workspace.focus());
        yield* press("ArrowDown");
        yield* focused("demo");
        yield* press("Escape");
        yield* focused("Workspace: demo");
        yield* press("n", "Enter");
        yield* focused("demo");
        yield* press("ArrowDown", "Enter");
        yield* showsDraft(window, ["keep me", "Claude Opus 5.5 · Low", "site", 1]);
        yield* focused("Workspace: site");
        yield* press("ArrowUp");
        yield* focused("New workspace…");
        yield* press("ArrowUp", "ArrowUp", "ArrowUp");
        yield* focused("demo");
        yield* press("Enter");
        yield* showsDraft(window, inDemo);
        yield* focused("Workspace: demo");

        yield* press("Enter", "End", "Enter");
        yield* settled(typedFocus(window), (label) => label === "Name");
        yield* press("Tab");
        yield* promise(() => window.page.keyboard.type("/a/given-up"));
        yield* press("Escape");
        yield* focused("Workspace: demo");
        expect(yield* workspacesOf(home.home)).toHaveLength(2);
        yield* showsDraft(window, inDemo);

        const headings = yield* headingsSeen(window);
        yield* press("Enter", "End", "Enter");
        yield* settled(typedFocus(window), (label) => label === "Name");
        yield* promise(() => window.page.keyboard.type("Shop"));
        yield* press("Tab");
        yield* promise(() => window.page.keyboard.type(`${home.dir}/shop`));
        yield* press("Enter");
        yield* focused("Message");
        yield* showsDraft(window, ["keep me", "Claude Opus 5.5 · Low", "Shop", 1]);
        yield* settled(rowsOf(window), (rows) => rows[2]?.length === 2);
        expect(yield* rowsOf(window)).toStrictEqual([
          ["demo"],
          ["site"],
          ["Shop", "keep me Draft"],
        ]);
        expect(yield* headings.read).toStrictEqual(["demo", "site", "Shop"]);
        yield* press("Enter");
        yield* hasSessions(home.home, ["Shop | claude-opus-5-5 | keep me +1"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "takes keys that come faster than the menu closes: Escape gives up with the focus back on the button of the menu, and no other key reaches the menu again or the message field",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(conversationPlugins);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        const { form } = formIn(window);
        const where = Effect.gen(function* () {
          const open = yield* promise(() => form.isVisible());
          return [open, open ? yield* typedFocus(window) : yield* focusedName(window)] as const;
        });
        yield* promise(() => newPage(window).workspace.focus());
        const menusOpened = promise(() =>
          window.page.evaluate(() => (globalThis as unknown as { menus: { n: number } }).menus.n),
        );
        const countMenus = promise(() =>
          window.page.evaluate(() => {
            const menus = { n: 0 };
            Object.assign(globalThis, { menus });
            let shown = false;
            new MutationObserver(() => {
              const now = [...document.querySelectorAll('[role="menu"]')].some((menu) =>
                menu.checkVisibility(),
              );
              if (now && !shown) menus.n += 1;
              shown = now;
            }).observe(document.body, { childList: true, subtree: true, attributes: true });
          }),
        );
        yield* countMenus;
        for (let nth = 0; nth < 10; nth += 1) {
          yield* burst(window, ["Enter", "End", "Enter", "Escape", "Escape"]);
          yield* settled(where, ([open, name]) => !open && name === "Workspace: demo");
          yield* Effect.sleep("200 millis");
          expect(yield* where).toStrictEqual([false, "Workspace: demo"]);
          expect(yield* menusOpened).toBe(nth + 1);
        }
        const bursts: Array<string> = [];
        for (const key of ["Enter", "Space", "Down", "k"]) {
          bursts.push(key);
          yield* burst(window, ["Enter", "End", "Enter", key]);
          yield* settled(where, ([open, name]) => open && name === "Name");
          expect(yield* where).toStrictEqual([true, "Name"]);
          expect(yield* promise(() => window.page.getByRole("menu").count())).toBe(0);
          expect(yield* typedIn(window)).toStrictEqual(["", ""]);
          expect(yield* alertsIn(window)).toStrictEqual([]);
          expect(yield* menusOpened).toBe(10 + bursts.length);
          yield* burst(window, ["Escape"]);
          yield* settled(where, ([open, name]) => !open && name === "Workspace: demo");
        }
        yield* showsDraft(window, ["", "Select model", "demo", 0]);
        expect(yield* workspacesOf(home.home)).toHaveLength(2);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is made once however often the user presses Create, and the form with what was typed stays until pico answers, whatever the keys and however many workspaces come meanwhile",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        const between = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* openForm(window);
        const { create, cancel, form } = formIn(window);
        yield* fill(window, { folder: "shop", name: "  " });
        yield* promise(() => create.click());
        yield* settled(alertsIn(window), (alerts) => alerts.length === 2);
        expect(yield* alertsIn(window)).toStrictEqual([
          "Enter a name.",
          "Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.",
        ]);
        yield* settled(typedFocus(window), (label) => label === "Name");
        yield* fill(window, { folder: " /a/shop " });
        yield* promise(() => create.click());
        yield* settled(typedFocus(window), (label) => label === "Name");
        expect(yield* workspacesOf(home.home)).toStrictEqual([]);

        const script = yield* scriptOn(home.home);
        yield* script("pico/workspaces/create", { name: "elsewhere", projects: [] });
        yield* settled(rowsOf(window), (rows) => rows.length === 1);
        yield* fill(window, { name: " My site " });
        yield* between.hold("pico/workspaces/create");
        yield* promise(() =>
          create.evaluate((button) => {
            (button as HTMLElement).click();
            (button as HTMLElement).click();
          }),
        );
        yield* settled(between.waiting, (calls) => calls > 0);
        yield* promise(async () => {
          await formIn(window).name.press("Enter");
          await create.click({ force: true });
          for (let nth = 0; nth < 4; nth += 1) await window.page.keyboard.press("Escape");
          await cancel.click({ force: true });
          await window.page.keyboard.press("Escape");
        });
        yield* script("pico/workspaces/create", { name: "meanwhile", projects: [] });
        yield* settled(rowsOf(window), (rows) => rows.length === 2);
        // Playwright clicks only what is there for a mouse, which a form on its way out is not.
        yield* promise(() => formIn(window).name.click());
        expect(yield* typedIn(window)).toStrictEqual([" /a/shop ", " My site "]);
        expect(yield* promise(() => create.innerText())).toBe("Creating…");
        expect(yield* between.waiting).toBe(1);
        yield* between.release;
        yield* promise(() => form.waitFor({ state: "hidden" }));
        yield* settled(focusedName(window), (name) => name === "Message");
        yield* settled(rowsOf(window), (rows) => rows.length === 3);
        expect(yield* rowsOf(window)).toStrictEqual([["elsewhere"], ["meanwhile"], ["My site"]]);
        expect(yield* workspacesOf(home.home)).toStrictEqual([
          ["elsewhere"],
          ["meanwhile"],
          ["My site", "/a/shop"],
        ]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is not made while pico is stopped, and one press makes it once pico is back, with what was typed",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith("", conversationPlugins);
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* openForm(window);
        yield* chooseFolder(window, { folder: "/a/demo" });
        yield* settled(typedIn(window), ([, name]) => name === "demo");
        yield* fill(window, { name: "My site" });
        yield* chooseFolder(window, { folder: "/a/shop" });
        yield* settled(typedIn(window), ([folder]) => folder === "/a/shop");
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* promise(() => formIn(window).create.click());
        yield* settled(alertsIn(window), (alerts) => alerts.length === 1);
        expect((yield* alertsIn(window))[0]).toMatch(
          /^pico is not reachable, so nothing was created: .*\. Try again once it is running\.$/u,
        );
        expect(yield* typedIn(window)).toStrictEqual(["/a/shop", "My site"]);
        yield* startDaemon(home);
        yield* settled(statusOf(window), (status) => status === "Connected");
        yield* promise(() => formIn(window).create.click());
        yield* settled(rowsOf(window), (rows) => rows.length === 1);
        expect(yield* workspacesOf(home.home)).toStrictEqual([["My site", "/a/shop"]]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "that pico made before the connection was lost is not made again: the form says that it may be there, and the tree lists it once the connection is back",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(conversationPlugins);
        const proxy = yield* droppingProxy(home.home);
        const window = yield* launch(proxy.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* openForm(window);
        yield* fill(window, { folder: "/a/shop" });
        yield* proxy.holdAnswers;
        yield* promise(() => formIn(window).create.click());
        yield* settled(workspacesOf(home.home), (all) => all.length === 3);
        yield* proxy.drop;
        yield* settled(alertsIn(window), (alerts) => alerts.length === 1);
        expect(yield* alertsIn(window)).toStrictEqual([
          "pico did not answer, so the workspace may or may not have been created. Look for it in the list of workspaces before you create it again.",
        ]);
        expect(yield* typedIn(window)).toStrictEqual(["/a/shop", "shop"]);
        yield* settled(rowsOf(window), (rows) => rows.length === 3);
        expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site"], ["shop"]]);
        yield* Effect.sleep("2 seconds");
        expect(yield* workspacesOf(home.home)).toHaveLength(3);
        yield* promise(() => formIn(window).cancel.click());
        yield* settled(focusedName(window), (name) => name === "Workspace: demo");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "is made again after a lost answer only by a new press: an Enter that stays down in a field or on Create acts once",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspacesWith(conversationPlugins);
        const window = yield* launch(home.home, yield* tempDir);
        const between = yield* betweenPico(window);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        const { form, name, create } = formIn(window);
        const { keyboard } = window.page;
        // A second down without an up is what the browser sends for a key that stays down.
        const enterDown = promise(() => keyboard.down("Enter"));
        let made = (yield* workspacesOf(home.home)).length;
        for (const focused of [name, create]) {
          yield* openForm(window);
          yield* fill(window, { folder: "/a/shop" });
          yield* between.cutAfter("pico/workspaces/create");
          yield* promise(() => focused.focus());
          yield* enterDown;
          yield* settled(
            Effect.andThen(enterDown, alertsIn(window)),
            (alerts) => alerts.length === 1,
          );
          yield* settled(statusOf(window), (status) => status === "Connected");
          made += 1;
          yield* settled(rowsOf(window), (rows) => rows.length === made);
          for (let nth = 0; nth < 10; nth += 1) yield* enterDown;
          yield* Effect.sleep("500 millis");
          expect(yield* workspacesOf(home.home)).toHaveLength(made);
          expect((yield* alertsIn(window))[0]).toMatch(/^pico did not answer/u);

          yield* promise(() => keyboard.up("Enter"));
          yield* promise(() => keyboard.press("Enter"));
          yield* promise(() => form.waitFor({ state: "hidden" }));
          made += 1;
          expect(yield* workspacesOf(home.home)).toHaveLength(made);
        }
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "gives its folder dialog to the page alone, not to a frame in it",
    () =>
      Effect.gen(function* () {
        const window = yield* launch(yield* tempDir, yield* tempDir);
        const { page } = window;
        yield* promise(() =>
          page.evaluate(() => {
            for (const attributes of [
              { srcdoc: "<p>in</p>" },
              { srcdoc: "<p>in</p>", sandbox: "allow-scripts" },
              { src: "about:blank" },
            ]) {
              const frame = document.createElement("iframe");
              for (const [name, value] of Object.entries(attributes))
                frame.setAttribute(name, value);
              document.body.append(frame);
            }
          }),
        );
        yield* settled(
          Effect.sync(() => page.frames().length),
          (frames) => frames === 4,
        );
        const bridges = yield* Effect.forEach(page.frames(), (frame) =>
          promise(() => frame.evaluate(() => "picoDesktop" in globalThis)),
        );
        expect(bridges).toStrictEqual([true, false, false, false]);
        expect(yield* folderDialogs(window)).toStrictEqual([]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
