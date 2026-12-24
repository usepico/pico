import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltTestApp, type Window } from "../test/electron.ts";
import {
  boxOf,
  click,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  shownIn,
  todoList,
} from "../test/layout-window.ts";
import { agentAt, Fixtures } from "../test/plugins.ts";

const resize = ({ app }: Window, width: number, height: number) =>
  promise(() =>
    app.evaluate(
      ({ BrowserWindow }, size) => BrowserWindow.getAllWindows()[0]?.setContentSize(...size),
      [width, height] as const,
    ),
  );

// How far the open menu reaches past each edge of the window, 0 where it stays inside.
const overflow = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const menu = document.querySelector('[role="menu"]:popover-open');
      if (menu === null) return null;
      const { left, top, right, bottom } = menu.getBoundingClientRect();
      return {
        left: Math.max(0, -left),
        top: Math.max(0, -top),
        right: Math.max(0, right - innerWidth),
        bottom: Math.max(0, bottom - innerHeight),
      };
    }),
  );

const inside = { left: 0, top: 0, right: 0, bottom: 0 };

layer(Layer.mergeAll(BuiltTestApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the + menu of the desktop window's Panels", (it) => {
  it.effect(
    "stays inside a narrow, low window, and opens below its + when there is room",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo, badUi } = yield* Fixtures;
        const agent = yield* agentAt(yield* startServer(home, serverDir, [ui, todo, badUi]));
        yield* agent.add("one");

        const window = yield* launch(home, userData);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "acme/todo/list");
        yield* click(todoList(yield* shownIn(window, 0)), "one");
        yield* settled(panels(window), (shown) => shown.length === 2);

        yield* resize(window, 300, 120);
        yield* promise(() => panel(window, 1).getByRole("button", { name: "Open a tab" }).click());
        yield* settled(overflow(window), (shown) => shown !== null);
        expect(yield* overflow(window)).toStrictEqual(inside);
        yield* promise(() => window.page.keyboard.press("Escape"));
        yield* settled(overflow(window), (shown) => shown === null);
        yield* resize(window, 420, 600);
        const plus = yield* boxOf(panel(window, 1).getByRole("button", { name: "Open a tab" }));
        yield* promise(() => panel(window, 1).getByRole("button", { name: "Open a tab" }).click());
        yield* settled(overflow(window), (shown) => shown !== null);
        expect(yield* overflow(window)).toStrictEqual(inside);
        const menu = window.page.getByRole("menu");
        expect((yield* boxOf(menu)).y).toBeGreaterThanOrEqual(plus.y + plus.height);
        yield* promise(() => menu.getByRole("menuitem", { name: "acme/todo/list" }).click());
        yield* settled(
          promise(() =>
            panel(window, 0).evaluate((group) => group.classList.contains("dv-active-group")),
          ),
          (focused) => focused,
        );
      }).pipe(Effect.scoped),
    120_000,
  );
});
// throwaway
