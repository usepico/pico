import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { chosen, fieldValue, launch, promise, settled, statusOf } from "../test/layout-window.ts";
import {
  chooseModel,
  chooseWorkspace,
  hasSessions,
  newPage,
  pressNew,
  send,
  sessionsOf,
  showSidebarTree,
  rowsOf,
} from "../test/new-session.ts";
import { fill, formIn } from "../test/new-workspace.ts";
import { FirstParty, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";

// A draft that was started while the home had no workspace, in a window whose home then gets demo and site.
const draftBeforeWorkspaces = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const window = yield* launch(home.home, yield* tempDir);
  yield* showSidebarTree(window);
  yield* pressNew(window);
  yield* chooseModel(window, "opus-5-5");
  for (const name of ["demo", "site"])
    yield* script("pico/workspaces/create", { name, projects: [`${home.dir}/${name}`] });
  yield* settled(rowsOf(window), (rows) => rows.length === 2);
  return { home, daemon, window };
});

const typeAndSend = (window: Parameters<typeof newPage>[0], text: string) =>
  Effect.gen(function* () {
    yield* promise(() => newPage(window).field.fill(text));
    yield* send(window);
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.hooked), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the first send of a draft that has no workspace, in a home that has some", (it) => {
  it.effect(
    "opens the menu of workspaces, sends once to the one picked, and sends nothing when the menu is closed first or a workspace is picked by hand after that",
    () =>
      Effect.gen(function* () {
        const { home, window } = yield* draftBeforeWorkspaces;
        yield* typeAndSend(window, "Read the README");
        const menu = window.page.getByRole("menu");
        yield* promise(() => menu.waitFor());
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => menu.waitFor({ state: "hidden" }));
        yield* chooseWorkspace(window, "demo");
        yield* promise(() => window.page.waitForTimeout(500));
        expect(yield* sessionsOf(home.home)).toStrictEqual([]);
        expect(yield* fieldValue(newPage(window).field)).toBe("Read the README");

        yield* promise(() => window.page.getByRole("button", { name: "Workspace: demo" }).click());
        yield* promise(() => window.page.getByRole("menuitemradio", { name: "site" }).click());
        yield* promise(() => menu.waitFor({ state: "hidden" }));
        yield* promise(() => newPage(window).field.press("Enter"));
        yield* hasSessions(home.home, ["site | claude-opus-5-5 | Read the README +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "asks which workspace while pico is stopped, from the last list it had, and sends nothing until a workspace is picked",
    () =>
      Effect.gen(function* () {
        const { daemon, window } = yield* draftBeforeWorkspaces;
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* typeAndSend(window, "Read the README");
        yield* promise(() => window.page.getByRole("menu").waitFor());
        expect(yield* promise(() => formIn(window).form.count())).toBe(0);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => window.page.getByRole("menu").waitFor({ state: "hidden" }));
        expect(yield* fieldValue(newPage(window).field)).toBe("Read the README");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "opens a new chat in the workspace the tree listed at once when New session is pressed while pico is stopped, as a draft of that workspace",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const daemon = yield* startDaemon(home);
        const script = yield* scriptOn(home.home);
        yield* script("pico/workspaces/create", {
          name: "harbor",
          projects: [`${home.dir}/harbor`],
        });
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* settled(rowsOf(window), (rows) => rows.length === 1);
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* pressNew(window);
        yield* promise(() => newPage(window).field.fill("Read the README"));
        yield* settled(rowsOf(window), ([group]) => group?.[0] === "harbor" && group.length === 2);
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "gives a chat opened from the + menu the workspace the first send made, in a window that never showed the tree",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        const openChat = Effect.gen(function* () {
          yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
          yield* promise(() => chosen(window, "New session", "command").click());
          yield* promise(() => newPage(window).field.waitFor());
        });
        yield* openChat;
        expect(yield* promise(() => newPage(window).workspace.innerText())).toBe(
          "Choose a workspace",
        );
        yield* chooseModel(window, "opus-5-5");
        yield* typeAndSend(window, "Read the README");
        yield* promise(() => window.page.getByRole("menuitem", { name: "New workspace…" }).click());
        yield* promise(() => formIn(window).form.waitFor());
        yield* fill(window, { folder: `${home.dir}/harbor` });
        yield* promise(() => formIn(window).create.click());
        yield* hasSessions(home.home, ["harbor | claude-opus-5-5 | Read the README +0"]);
        yield* openChat;
        yield* settled(
          promise(() => newPage(window).workspace.innerText()),
          (label) => label === "harbor",
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "sends to no workspace when the first send's menu has No workspace picked, in a home with no workspace, and the chip then says so",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "opus-5-5");
        yield* typeAndSend(window, "Read the README");
        const menu = window.page.getByRole("menu");
        yield* promise(() => menu.waitFor());
        expect(yield* promise(() => menu.getByRole("menuitemradio").allInnerTexts())).toStrictEqual(
          ["No workspace"],
        );
        yield* promise(() => menu.getByRole("menuitemradio", { name: "No workspace" }).click());
        yield* hasSessions(home.home, [" | claude-opus-5-5 | Read the README +0"]);
      }).pipe(Effect.scoped),
    180_000,
  );
});
