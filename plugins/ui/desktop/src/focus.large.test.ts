import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltTestApp, quit, type Window } from "../test/electron.ts";
import {
  click,
  contentOf,
  drag,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  shownIn,
  tabIn,
  todoList,
} from "../test/layout-window.ts";
import { agentAt, Fixtures } from "../test/plugins.ts";

layer(Layer.mergeAll(BuiltTestApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the focus order of the desktop window's Panels", (it) => {
  it.effect(
    "opens a tab beside its caller, after a quit and relaunch, in the Panel focused most recently before the quit",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { home, serverDir } = yield* picoHome;
        const { ui, todo } = yield* Fixtures;
        const agent = yield* agentAt(yield* startServer(home, serverDir, [ui, todo]));
        for (const text of ["one", "two", "three"]) yield* agent.add(text);
        const focused = (window: Window, n: number) =>
          promise(() =>
            panel(window, n).evaluate((group) => group.classList.contains("dv-active-group")),
          );

        const first = yield* launch(home, userData);
        yield* settled(panels(first), (shown) => shown.length === 1);
        yield* openFromMenu(first, 0, "acme/todo/list");
        const list = todoList(yield* shownIn(first, 0));
        yield* click(list, "one");
        yield* click(list, "two");
        yield* settled(panels(first), (shown) => shown[1]?.length === 2);
        const middle = yield* contentOf(first, 1);
        yield* drag(first, tabIn(first, 1, "acme/todo/item").last(), {
          x: middle.x + middle.width - 10,
          y: middle.y + middle.height / 2,
        });
        yield* settled(panels(first), (shown) => shown.length === 3);
        yield* promise(() => tabIn(first, 2, "acme/todo/item").click());
        yield* settled(focused(first, 2), (yes) => yes);
        yield* promise(() => tabIn(first, 0, "acme/todo/list").click());
        yield* settled(focused(first, 0), (yes) => yes);
        expect(yield* panels(first)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item *"],
          ["acme/todo/item *"],
        ]);
        yield* quit(first);

        const again = yield* launch(home, userData);
        yield* settled(panels(again), (shown) => shown.length === 3);
        yield* click(todoList(yield* shownIn(again, 0)), "three");
        yield* settled(panels(again), (shown) => shown.flat().length === 4);
        expect(yield* panels(again)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item *"],
          ["acme/todo/item", "acme/todo/item *"],
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
