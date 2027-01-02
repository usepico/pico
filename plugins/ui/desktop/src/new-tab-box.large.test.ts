import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { homeWithAutomations, launchWithKeys, mod, plus, press } from "../test/keys-home.ts";
import { homeWithMessages } from "../test/history-home.ts";
import { homeWithSessions, sessions } from "../test/palette-home.ts";
import {
  newSpace,
  onlyPanel,
  panels,
  pickSidebar,
  promise,
  resize,
  sessionRow,
  settled,
  showsPanels,
  sidebarToggle,
  spaces,
  tabIn,
  textIn,
} from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import {
  fieldFocused,
  fieldsOf,
  fieldOf,
  groupsIn,
  headings,
  intruder,
  launchWithTabBox,
  notesInNewTab,
  placeOf,
  searchBox,
  tabBox,
  typeIn,
} from "../test/new-tab-box.ts";
import { emptyPanel, panelWith, panelWithout } from "../test/panel-with.ts";
import { FirstParty, paletteOff } from "../test/pico.ts";

const fixLayout = "Fix flaky layout test";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the New tab box of the desktop window", (it) => {
  it.effect(
    "opens on Mod+T over a message field, with New session first and no tab made, and a query shows its groups, and Mod+K shows the groups it did",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* homeWithMessages;
        yield* script("pico/workspaces/create", { name: "dune", projects: [`${home.dir}/dune`] });
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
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
        yield* promise(() => window.page.mouse.click(5, 300));
        yield* Effect.sleep("400 millis");
        expect(yield* promise(() => box.isVisible())).toBe(true);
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
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a pick of the box from the + of the right Panel in that Panel, a new session of a workspace and a Settings page, and leaves the Panel in use as it was",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* resize(window, 1500, 800);
        yield* settled(
          promise(() => page.evaluate(() => document.documentElement.clientWidth)),
          (wide) => wide === 1500,
        );
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.waitFor());
        yield* promise(() =>
          sessionRow(window, sessions.layout[0]).click({ modifiers: ["ControlOrMeta"] }),
        );
        yield* settled(
          panels(window),
          (shown) => shown.length === 2 && shown[1]?.[0]?.startsWith(fixLayout) === true,
        );
        const left = panelWithout(window, fixLayout);
        const right = panelWith(window, fixLayout);
        yield* promise(() => left.getByRole("tab").click());
        const leftTabs = yield* panels(window).pipe(Effect.map((shown) => shown[0]));
        expect(leftTabs).toStrictEqual(["New session *"]);

        yield* promise(() => plus(window, right).click());
        const box = tabBox(window);
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "harbor");
        yield* settled(
          groupsIn(box),
          (shown) => headings(shown).includes("Workspaces"),
          "20 seconds",
        );
        const workspaces = yield* groupsIn(box).pipe(
          Effect.map((shown) => shown.find(({ group }) => group === "Workspaces")),
        );
        expect(workspaces?.rows.map(({ text }) => text)).toStrictEqual(["harbor"]);
        yield* promise(() => box.getByRole("option", { name: /^harbor/u }).click());
        yield* settled(panels(window), (shown) => shown[1]?.length === 2, "20 seconds");
        expect((yield* panels(window))[0]).toStrictEqual(leftTabs);
        expect((yield* panels(window))[1]?.at(-1)).toBe("New session *");
        expect(
          yield* promise(() => page.locator('section[aria-label="New session"]').count()),
        ).toBe(2);

        yield* promise(() => left.getByRole("tab").click());
        yield* promise(() => plus(window, right).click());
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
        expect((yield* panels(window))[0]).toStrictEqual(leftTabs);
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
      const field = page.locator(`section[aria-label="Session ${id}"] [data-message-field]`);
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

  it.effect(
    "says Go to open tab for a session open in another tab or another Space, and shows that tab and adds none",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => sessionRow(window, sessions.layout[0]).click());
        yield* settled(panels(window), (shown) => shown[0]?.[0]?.startsWith("Fix flaky") === true);
        yield* promise(() =>
          sessionRow(window, sessions.tide[0]).click({ modifiers: ["ControlOrMeta"] }),
        );
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* promise(() => tabIn(window, fixLayout).click());
        const before = yield* showsPanels(window, [
          ["Fix flaky layout test *"],
          ["Check the tide tables *"],
        ]);
        const box = tabBox(window);
        const detailOf = (title: string) =>
          groupsIn(box).pipe(
            Effect.map(
              (shown) =>
                shown.flatMap(({ rows }) => rows).find(({ text }) => text === title)?.detail,
            ),
          );

        yield* press(window, mod("t"));
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "tide");
        yield* settled(detailOf("Check the tide tables"), (detail) => detail !== undefined);
        expect(yield* detailOf("Check the tide tables")).toBe("Go to open tab");
        yield* press(window, "Enter");
        yield* promise(() => box.waitFor({ state: "hidden" }));
        yield* settled(panels(window), (shown) => shown[1]?.[0]?.endsWith("*") === true);
        expect(yield* panels(window)).toStrictEqual([
          ["Fix flaky layout test *"],
          ["Check the tide tables *"],
        ]);
        expect(before).toStrictEqual([["Fix flaky layout test *"], ["Check the tide tables *"]]);

        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        yield* press(window, mod("t"));
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "layout");
        yield* settled(detailOf("Fix flaky layout test"), (detail) => detail !== undefined);
        expect(yield* detailOf("Fix flaky layout test")).toBe("Go to open tab");
        yield* press(window, "Enter");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(yield* spaces(window)).toHaveLength(2);
        expect(yield* panels(window)).toStrictEqual(before);
        expect(yield* promise(() => page.locator("[data-message-field]:visible").count())).toBe(2);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "opens a page picked from Open… of an empty Panel in that Panel",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.waitFor());
        yield* promise(() =>
          sessionRow(window, sessions.layout[0]).click({ modifiers: ["ControlOrMeta"] }),
        );
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* promise(() =>
          tabIn(window, fixLayout)
            .getByRole("button", { name: /^Close/u })
            .click(),
        );
        yield* settled(panels(window), (shown) => shown[1]?.length === 0);
        yield* promise(() => tabIn(window, "New session").click());
        const left = (yield* panels(window))[0];
        const search = yield* placeOf(window, searchBox(window), () => press(window, mod("k")));
        const box = tabBox(window);
        const openIt = () =>
          promise(() => emptyPanel(window).getByRole("button", { name: "Open…" }).click());
        expect(yield* placeOf(window, box, openIt)).toStrictEqual(search);
        yield* openIt();
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "settings");
        yield* settled(
          groupsIn(box),
          (shown) => shown.some(({ group, rows }) => group === "Pages" && rows.length > 0),
          "20 seconds",
        );
        yield* press(window, "Enter");
        yield* settled(panels(window), (shown) => shown[1]?.[0]?.startsWith("Settings") === true);
        expect(yield* panels(window)).toStrictEqual([left, ["Settings *"]]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the group of a user's plugin that lists its source in the New tab box only, and skips a handler that lists a group of another plugin",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions({ notes: notesInNewTab, intruder });
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* press(window, mod("t"));
        const box = tabBox(window);
        yield* promise(() => box.waitFor());
        yield* typeIn(box, "tide");
        yield* settled(
          groupsIn(box),
          (shown) => headings(shown).join() === "Sessions,Notes",
          "20 seconds",
        );
        const found = yield* groupsIn(box);
        expect(headings(found)).toStrictEqual(["Sessions", "Notes"]);
        expect(found[1]?.rows.map(({ text }) => text)).toStrictEqual(["Tide tables to print"]);
        yield* press(window, "Escape");
        yield* promise(() => box.waitFor({ state: "hidden" }));

        yield* press(window, mod("k"));
        const search = searchBox(window);
        yield* promise(() => search.waitFor());
        yield* typeIn(search, "tide");
        yield* settled(
          groupsIn(search),
          (shown) => shown.some(({ group }) => group === "Sessions"),
          "20 seconds",
        );
        expect(headings(yield* groupsIn(search))).not.toContain("Notes");
        expect(headings(yield* groupsIn(search))).not.toContain("More");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens at the place of the Mod+K box, with its left, top and width, from Mod+T and the + of each Panel, with the sidebar shown or hidden and in a window 640 wide, and inside the window",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithTabBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* resize(window, 1500, 800);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.waitFor());
        yield* promise(() =>
          sessionRow(window, sessions.layout[0]).click({ modifiers: ["ControlOrMeta"] }),
        );
        yield* settled(
          panels(window),
          (shown) => shown.length === 2 && shown[1]?.[0]?.startsWith(fixLayout) === true,
        );
        yield* promise(() => tabIn(window, "New session").click());

        const left = panelWithout(window, fixLayout);
        const right = panelWith(window, fixLayout);
        const around = (name: string) =>
          Effect.gen(function* () {
            const search = yield* placeOf(window, searchBox(window), () => press(window, mod("k")));
            const entrances = {
              "Mod+T": () => press(window, mod("t")),
              "+ left": () => promise(() => plus(window, left).click()),
              "+ right": () => promise(() => plus(window, right).click()),
            };
            for (const [entrance, open] of Object.entries(entrances)) {
              const found = yield* placeOf(window, tabBox(window), open);
              expect(found, `${name}, ${entrance}`).toStrictEqual(search);
            }
            const width = yield* promise(() => page.evaluate(() => globalThis.innerWidth));
            expect(search.left).toBeGreaterThanOrEqual(0);
            expect(search.left + search.width).toBeLessThanOrEqual(width);
          });

        yield* around("1500 wide, sidebar shown");
        yield* promise(() => sidebarToggle(window).click());
        yield* around("1500 wide, sidebar hidden");
        yield* resize(window, 640, 700);
        yield* settled(
          promise(() => page.evaluate(() => document.documentElement.clientWidth)),
          (wide) => wide === 640,
        );
        yield* around("640 wide, sidebar hidden");
        yield* promise(() => sidebarToggle(window).click());
        yield* around("640 wide, sidebar shown");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "shows the dropdown, with the rows it has with no box, for Mod+T and the + and Open… while palette-ui is off, and a picked row opens its tab",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithAutomations(paletteOff);
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        const shown = () =>
          promise(() =>
            page.getByTestId("ui-page/menu").and(page.locator(":popover-open")).count(),
          );
        const rows = () =>
          promise(() =>
            page
              .getByTestId("ui-page/menu")
              .and(page.locator(":popover-open"))
              .getByRole("menuitem")
              .allInnerTexts(),
          );
        const want = ["New session", "Automations", "Phones", "Settings", "Plugins", "Sessions"];
        yield* settled(
          promise(() => plus(window).isVisible()),
          (visible) => visible,
        );
        yield* promise(() => onlyPanel(window).getByRole("button", { name: "Open…" }).click());
        yield* settled(shown(), (n) => n === 1);
        expect(yield* rows()).toStrictEqual(want);
        yield* press(window, "Escape");
        yield* settled(shown(), (n) => n === 0);
        yield* press(window, mod("t"));
        yield* settled(shown(), (n) => n === 1);
        expect(yield* rows()).toStrictEqual(want);
        expect(yield* promise(() => page.getByRole("dialog", { name: "New tab" }).count())).toBe(0);
        yield* promise(() => page.getByRole("menuitem", { name: "Settings", exact: true }).click());
        yield* settled(panels(window), (all) => all[0]?.[0]?.startsWith("Settings") === true);
        yield* promise(() => plus(window).click());
        yield* settled(shown(), (n) => n === 1);
        expect(yield* rows()).toStrictEqual(want);
        expect(yield* promise(() => page.getByRole("dialog", { name: "New tab" }).count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );
});
