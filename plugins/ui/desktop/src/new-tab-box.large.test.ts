import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { homeWithAutomations, launchWithKeys, mod, plus, press } from "../test/keys-home.ts";
import { homeWithMessages } from "../test/history-home.ts";
import { homeWithSessions, sessions } from "../test/palette-home.ts";
import {
  panel,
  panels,
  pickSidebar,
  promise,
  resize,
  sessionRow,
  settled,
  textIn,
} from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import {
  fieldFocused,
  fieldsOf,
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

  it.effect(
    "opens the box over the Panel whose + was clicked, and a pick opens its tab there, a Settings page and a new session of a workspace, and leaves the Panel in use as it was",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* resize(window, 1500, 800);
        yield* settled(
          promise(() => page.evaluate(() => window.innerWidth)),
          (wide) => wide === 1500,
        );
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.waitFor());
        yield* promise(() =>
          sessionRow(window, sessions.layout[0]).click({ modifiers: ["ControlOrMeta"] }),
        );
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* promise(() => panel(window, 0).getByRole("tab").first().click());
        const left = yield* panels(window).pipe(Effect.map((shown) => shown[0]));
        expect(left).toStrictEqual(["New session *"]);

        yield* promise(() => plus(window, 1).click());
        const box = tabBox(window);
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "harbor");
        yield* settled(groupsIn(box), (shown) => headings(shown).includes("Workspaces"), "20 seconds");
        const over = yield* promise(async () => ({
          box: await box.boundingBox(),
          panel: await panel(window, 1).boundingBox(),
        }));
        const centre = (rect: { x: number; width: number } | null) =>
          (rect?.x ?? 0) + (rect?.width ?? 0) / 2;
        expect(Math.abs(centre(over.box) - centre(over.panel))).toBeLessThanOrEqual(1);
        yield* shoot(window, "ntb-right");
        const workspaces = yield* groupsIn(box).pipe(
          Effect.map((shown) => shown.find(({ group }) => group === "Workspaces")),
        );
        expect(workspaces?.rows.map(({ text }) => text)).toStrictEqual(["harbor"]);
        yield* promise(() => box.getByRole("option", { name: /^harbor/u }).click());
        yield* settled(panels(window), (shown) => shown[1]?.length === 2, "20 seconds");
        expect((yield* panels(window))[0]).toStrictEqual(left);
        expect((yield* panels(window))[1]?.at(-1)).toBe("New session *");
        expect(yield* promise(() => page.locator('section[aria-label="New session"]').count())).toBe(
          2,
        );

        yield* promise(() => plus(window, 1).click());
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "settings");
        yield* settled(
          groupsIn(box),
          (shown) => shown.some(({ group, rows }) => group === "Pages" && rows.length > 0),
          "20 seconds",
        );
        yield* press(window, "Enter");
        yield* settled(
          panels(window),
          (shown) => shown[1]?.at(-1)?.startsWith("Settings") === true,
          "20 seconds",
        );
        expect((yield* panels(window))[1]?.at(-1)).toBe("Settings *");
        expect((yield* panels(window))[0]).toStrictEqual(left);
      }).pipe(Effect.scoped),
    300_000,
  );

  const typingIn = (entrance: "tab-enter" | "palette-workspace" | "tab-workspace") =>
    Effect.gen(function* () {
      const { home, script, workspace } = yield* homeWithAutomations();
      const model = { provider: "anthropic", model: "claude-fable-5" };
      const id = sessions.launch[0];
      yield* script("pico/loop/create", { id, cwd: `${home.dir}/harbor`, model });
      yield* script("pico/workspaces/open", { workspace: workspace ?? "", session: id });
      const window = yield* launchWithTabBox(home.home, yield* tempDir);
      const { page } = window;
      yield* settled(panels(window), (shown) => shown.length === 1);
      yield* pickSidebar(window, "Sessions");
      yield* promise(() => sessionRow(window, id).click());
      const field = page.locator("[data-message-field]").first();
      yield* promise(() => field.click());
      yield* promise(() => page.keyboard.type("half a thought"));
      if (entrance === "palette-workspace") {
        yield* press(window, mod("k"));
        yield* typeIn(searchBox(window), "harbor");
        yield* settled(
          groupsIn(searchBox(window)),
          (shown) => shown.some(({ group, rows }) => group === "Workspaces" && rows.length > 0),
          "20 seconds",
        );
        yield* promise(() =>
          searchBox(window)
            .getByRole("option", { name: /^harbor/u })
            .click(),
        );
      } else {
        yield* press(window, mod("t"));
        const box = tabBox(window);
        yield* promise(() => box.waitFor());
        if (entrance === "tab-workspace") {
          yield* typeIn(box, "harbor");
          yield* settled(
            groupsIn(box),
            (shown) => shown.some(({ group, rows }) => group === "Workspaces" && rows.length > 0),
            "20 seconds",
          );
          yield* promise(() => box.getByRole("option", { name: /^harbor/u }).click());
        } else {
          yield* settled(fieldFocused(box), (focused) => focused, "20 seconds");
          yield* press(window, "Enter");
        }
      }
      yield* settled(
        fieldsOf(window),
        (fields) => fields.length === 2 && fields[1]?.focused === true,
        "20 seconds",
      );
      yield* promise(() => page.keyboard.type("found"));
      expect(yield* fieldsOf(window)).toStrictEqual([
        { text: "half a thought", focused: false },
        { text: "found", focused: true },
      ]);
    }).pipe(Effect.scoped);

  it.effect(
    "takes the typing from Mod+T and Enter on New session",
    () => typingIn("tab-enter"),
    240_000,
  );

  it.effect(
    "takes the typing from a workspace row picked in the Mod+K box",
    () => typingIn("palette-workspace"),
    240_000,
  );

  it.effect(
    "takes the typing from a workspace row picked in the New tab box",
    () => typingIn("tab-workspace"),
    240_000,
  );
});
