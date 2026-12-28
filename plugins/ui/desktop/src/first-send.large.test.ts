import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { launch, promise, settled, statusOf } from "../test/layout-window.ts";
import {
  chooseModel,
  chooseWorkspace,
  hasSessions,
  newPage,
  pressNew,
  send,
  sessionsOf,
  showSidebarTree,
  twoWorkspaces,
} from "../test/new-session.ts";
import { formIn } from "../test/new-workspace.ts";
import { FirstParty } from "../test/pico.ts";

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
        const { home } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "opus-5-5");
        yield* typeAndSend(window, "Read the README");
        const menu = window.page.getByRole("menu");
        yield* promise(() => menu.waitFor());
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => menu.waitFor({ state: "hidden" }));
        yield* chooseWorkspace(window, "demo");
        yield* promise(() => window.page.waitForTimeout(500));
        expect(yield* sessionsOf(home.home)).toStrictEqual([]);
        expect(yield* promise(() => newPage(window).field.inputValue())).toBe("Read the README");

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
        const { home, daemon } = yield* twoWorkspaces;
        const window = yield* launch(home.home, yield* tempDir);
        yield* showSidebarTree(window);
        yield* pressNew(window);
        yield* chooseModel(window, "opus-5-5");
        yield* promise(() => newPage(window).workspace.waitFor());
        yield* daemon.stop;
        yield* settled(statusOf(window), (status) => status === "Disconnected");
        yield* typeAndSend(window, "Read the README");
        yield* promise(() => window.page.getByRole("menu").waitFor());
        expect(yield* promise(() => formIn(window).form.count())).toBe(0);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* promise(() => window.page.getByRole("menu").waitFor({ state: "hidden" }));
        expect(yield* promise(() => newPage(window).field.inputValue())).toBe("Read the README");
      }).pipe(Effect.scoped),
    180_000,
  );
});
