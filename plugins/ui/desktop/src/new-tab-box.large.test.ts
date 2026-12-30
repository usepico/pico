import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { homeWithMessages } from "../test/history-home.ts";
import { mod, press } from "../test/keys-home.ts";
import { panels, pickSidebar, promise, settled, textIn } from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import {
  fieldFocused,
  fieldOf,
  groupsIn,
  headings,
  launchWithTabBox,
  shoot,
  searchBox,
  tabBox,
  typeIn,
} from "../test/new-tab-box.ts";
import { FirstParty } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the New tab box of the desktop window", (it) => {
  it.effect(
    "opens on Mod+T over a message field, with New session first and no tab made, and a query shows its groups, and Mod+K shows the groups it did",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithMessages;
        yield* script("pico/workspaces/create", { name: "dune", projects: [`${home.dir}/dune`] });
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.fill("half a sentence"));
        const before = yield* panels(window);

        yield* press(window, mod("t"));
        const box = tabBox(window);
        yield* promise(() => box.waitFor());
        yield* settled(
          groupsIn(box),
          (shown) => shown.length === 3 && shown[0]?.rows[0]?.selected === true,
          "20 seconds",
        );
        const opened = yield* groupsIn(box);
        expect(headings(opened)).toStrictEqual(["New session", "Sessions", "Pages"]);
        expect(opened[0]?.rows.map(({ text }) => text)).toStrictEqual(["New session"]);
        expect(opened.flatMap(({ rows }) => rows.filter(({ selected }) => selected))).toHaveLength(
          1,
        );
        expect(yield* promise(() => box.getByText("New tab", { exact: true }).isVisible())).toBe(
          true,
        );
        expect(yield* panels(window)).toStrictEqual(before);
        yield* shoot(window, "ntb-1");

        yield* press(window, "Escape");
        yield* promise(() => box.waitFor({ state: "hidden" }));
        expect(yield* panels(window)).toStrictEqual(before);
        yield* settled(
          promise(() => newPage(window).field.evaluate((e) => e === document.activeElement)),
          (focused) => focused,
        );
        expect(yield* promise(() => textIn(newPage(window).field))).toBe("half a sentence");

        yield* press(window, mod("t"));
        yield* promise(() => box.waitFor());
        yield* press(window, mod("k"));
        yield* Effect.sleep("400 millis");
        expect(yield* promise(() => box.isVisible())).toBe(true);
        expect(yield* promise(() => searchBox(window).count())).toBe(0);
        yield* press(window, mod("t"));
        yield* promise(() => box.waitFor({ state: "hidden" }));
        expect(yield* panels(window)).toStrictEqual(before);
        yield* settled(
          promise(() => newPage(window).field.evaluate((e) => e === document.activeElement)),
          (focused) => focused,
        );
        expect(yield* promise(() => textIn(newPage(window).field))).toBe("half a sentence");

        yield* press(window, mod("t"));
        yield* typeIn(box, "n");
        yield* settled(groupsIn(box), (shown) => shown.length >= 5, "20 seconds");
        const found = yield* groupsIn(box);
        expect(headings(found)).toStrictEqual([
          "New session",
          "Sessions",
          "Workspaces",
          "Automations",
          "Pages",
        ]);
        yield* shoot(window, "ntb-2");

        yield* typeIn(box, "zzzz");
        yield* promise(() => box.getByText("No matching results.").waitFor());
        yield* press(window, "Enter");
        yield* Effect.sleep("500 millis");
        expect(yield* promise(() => box.isVisible())).toBe(true);
        expect(yield* panels(window)).toStrictEqual(before);
        yield* press(window, "Escape");
        yield* promise(() => box.waitFor({ state: "hidden" }));

        yield* press(window, mod("k"));
        const search = searchBox(window);
        yield* promise(() => search.waitFor());
        yield* press(window, mod("t"));
        yield* Effect.sleep("400 millis");
        expect(yield* promise(() => search.isVisible())).toBe(true);
        expect(yield* promise(() => tabBox(window).count())).toBe(0);
        yield* settled(fieldFocused(search), (focused) => focused, "20 seconds");
        yield* promise(() => fieldOf(search).fill("n"));
        yield* settled(groupsIn(search), (shown) => shown.length >= 6, "20 seconds");
        const all = yield* groupsIn(search);
        expect(headings(all)).toStrictEqual([
          "Sessions",
          "Workspaces",
          "Automations",
          "Commands",
          "Pages",
          "Messages",
        ]);
        expect(yield* promise(() => search.getByText("New tab", { exact: true }).count())).toBe(0);
        yield* shoot(window, "ntb-k");
        expect(workspace).toBeDefined();
      }).pipe(Effect.scoped),
    300_000,
  );
});
