import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome } from "@usepico/ui-page/testing";
import type { Locator } from "playwright";
import { BuiltApp, quit } from "../test/electron.ts";
import {
  click,
  contentOf,
  drag,
  launch,
  openFromMenu,
  panelShowing,
  panels,
  promise,
  settled,
  shownIn,
  tabIn,
  todoList,
} from "../test/layout-window.ts";
import { panelWith } from "../test/panel-with.ts";
import { agentAt, Fixtures, startPico } from "../test/plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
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
        const agent = yield* agentAt(yield* startPico(home, serverDir, [ui, todo]));
        for (const text of ["one", "two", "three"]) yield* agent.add(text);
        const focused = (group: Locator) =>
          promise(() => group.evaluate((element) => element.classList.contains("dv-active-group")));

        const first = yield* launch(home, userData);
        yield* settled(panels(first), (shown) => shown.length === 1);
        yield* openFromMenu(first, "acme/todo/list");
        const list = todoList(yield* shownIn(first));
        yield* click(list, "one");
        yield* click(list, "two");
        yield* settled(panels(first), (shown) => shown[1]?.length === 2);
        const items = panelWith(first, "acme/todo/item");
        const middle = yield* contentOf(first, items);
        yield* drag(first, items.locator(".dv-tab.dv-active-tab"), {
          x: middle.x + middle.width - 10,
          y: middle.y + middle.height / 2,
        });
        yield* settled(panels(first), (shown) => shown.length === 3);
        const dragged = yield* panelShowing(
          first,
          first.page.locator("article", { hasText: "two" }),
        );
        yield* promise(() => dragged.getByRole("tab").click());
        yield* settled(focused(dragged), (yes) => yes);
        const listPanel = panelWith(first, "acme/todo/list");
        yield* promise(() => tabIn(first, "acme/todo/list").click());
        yield* settled(focused(listPanel), (yes) => yes);
        expect(yield* panels(first)).toStrictEqual([
          ["acme/todo/list *"],
          ["acme/todo/item *"],
          ["acme/todo/item *"],
        ]);
        yield* quit(first);

        const again = yield* launch(home, userData);
        yield* settled(panels(again), (shown) => shown.length === 3);
        yield* click(todoList(yield* shownIn(again, panelWith(again, "acme/todo/list"))), "three");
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
