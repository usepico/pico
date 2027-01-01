import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, type Window } from "../test/electron.ts";
import { Harbor, mod, press } from "../test/keys-home.ts";
import { quit } from "../test/electron.ts";
import {
  newSpace,
  panels,
  pickSidebar,
  promise,
  sessionRow,
  settled,
  spaces,
  textIn,
} from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import {
  addSessions,
  boxOf,
  homeWithSessions,
  launchWithBox,
  notesPlugin,
  ownWorkspace,
  rowsOf,
  newSessionId,
} from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

// A window on the shared home. The test adds sessions with titles of its own, so that a word it searches for finds
// only them. The first is the layout one.
const openedWith = (layout: string, ...others: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const made = yield* Effect.flatMap(Harbor.home, ownWorkspace);
    const layoutId = newSessionId();
    const list = [
      [layoutId, layout],
      ...others.map((title) => [newSessionId(), title] as const),
    ] as const;
    yield* addSessions(made, list);
    const window = yield* launchWithBox(made.home.home, yield* tempDir);
    return { window, layoutId, layout, list };
  });

const inMessage = ({ page }: Window, id: string) =>
  page.evaluate(
    (session) =>
      document.activeElement?.matches("[data-message-field]") === true &&
      document.activeElement.closest(`section[aria-label="Session ${session}"]`) !== null,
    id,
  );

const changing = {
  ...notesPlugin,
  "src/ui.ts": `import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { matchItems, PaletteSource, PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";
const type = "me/notes/notes";
const rows = (ids: string[]) => ids.map((id) => ({ id, label: "Row " + id, run: Effect.succeed(null) }));
export default UiPlugin.define(UiPlugin.api("me/notes", { features: [PaletteSource(type)] }), {
  features: PaletteSource(type).toLayer({
    search: (query) => Stream.concat(
      Stream.succeed(matchItems(query, rows(["a", "b", "c"]))),
      Stream.fromEffect(Effect.as(Effect.sleep("5 seconds"), matchItems(query, rows(["b", "c", "a"]))))
    ),
  }),
  hooks: [PaletteUi.hooks.sources.on("final", (all) => [{ type: ActionName.make(type), title: "Notes" }, ...all])],
});
`,
};

layer(
  Layer.mergeAll(
    BuiltApp.layer,
    FirstParty.layer,
    Harbor.layer.pipe(Layer.provide(FirstParty.layer)),
  ),
  {
    excludeTestServices: true,
    timeout: "4 minutes",
  },
)("the search box of the desktop window", (it) => {
  const layoutRow = (window: Window, title: string) =>
    boxOf(window).getByTestId("palette-ui/option").filter({ hasText: title });
  const layoutRowCentre = (window: Window, title: string) =>
    Effect.gen(function* () {
      const bounds = yield* promise(() => layoutRow(window, title).boundingBox());
      if (bounds === null) throw new Error("no row bounds");
      return { x: bounds.x + bounds.width / 2, y: bounds.y + bounds.height / 2 };
    });

  const selectedRows = (window: Window) =>
    Effect.map(rowsOf(window), (groups) =>
      groups.flatMap(({ rows }) => rows.filter((row) => row.selected).map(({ text }) => text)),
    );

  it.effect(
    "does not select the row under a mouse that rests where the box opens",
    () =>
      Effect.gen(function* () {
        const { window, layout } = yield* openedWith(
          "Fix wobbly layout test",
          "Check the tide tables",
        );
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* settled(rowsOf(window), (shown) => shown.length === 3);
        const at = yield* layoutRowCentre(window, layout);
        const first = (yield* selectedRows(window))[0];
        expect(first).not.toBe(yield* promise(() => layoutRow(window, layout).textContent()));
        yield* press(window, "Escape");
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        yield* promise(() => page.mouse.move(at.x, at.y));
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* settled(rowsOf(window), (shown) => shown.length === 3);
        yield* Effect.sleep("600 millis");
        expect(yield* selectedRows(window)).toStrictEqual([first]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "selects a row after one pointer event onto it, and Enter opens that row",
    () =>
      Effect.gen(function* () {
        const { window, layout, list } = yield* openedWith(
          "Fix crooked layout test",
          "Check the tide tables",
        );
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() => page.mouse.move(5, 5));
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* settled(rowsOf(window), (shown) => shown.length === 3);
        yield* Effect.sleep("600 millis");
        const layoutText = (yield* promise(() => layoutRow(window, layout).textContent())) ?? "";
        const first = (yield* selectedRows(window))[0];
        expect(first).not.toBe(layoutText);
        const at = yield* layoutRowCentre(window, layout);
        yield* promise(() => page.mouse.move(at.x, at.y, { steps: 1 }));
        yield* settled(selectedRows(window), ([now]) => now === layoutText);
        yield* press(window, "Enter");
        const [id = ""] = list.find(([, name]) => layoutText.includes(name)) ?? [];
        expect(id).not.toBe("");
        yield* promise(() =>
          page.locator(`section[aria-label="Session ${id}"]`).waitFor({ timeout: 10_000 }),
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the selected row when an answer slides another row under a pointer that rests",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions({ notes: changing });
        const window = yield* launchWithBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* promise(() => page.mouse.move(5, 5));
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* settled(rowsOf(window), (groups) =>
          groups.some(({ group, rows }) => group === "Notes" && rows.length === 3),
        );
        const bounds = yield* promise(() =>
          boxOf(window).getByTestId("palette-ui/option").filter({ hasText: "Row b" }).boundingBox(),
        );
        if (bounds === null) throw new Error("no row bounds");
        yield* promise(() =>
          page.mouse.move(bounds.x + bounds.width / 2, bounds.y + bounds.height / 2),
        );
        yield* settled(selectedRows(window), ([now]) => now === "Row b");
        yield* settled(rowsOf(window), (groups) =>
          groups.some(({ group, rows }) => group === "Notes" && rows[0]?.text === "Row b"),
        );
        yield* Effect.sleep("500 millis");
        expect(yield* selectedRows(window)).toStrictEqual(["Row b"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "opens on Mod+K from a message field with the focus in it, lists sessions, commands and pages, and closes on the same key with the focus and the text back",
    () =>
      Effect.gen(function* () {
        const { window } = yield* openedWith("Fix flaky layout test");
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.fill("half a sentence"));
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() => cdp.send("Emulation.setCPUThrottlingRate", { rate: 6 }));
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        expect(
          yield* promise(() => page.evaluate(() => document.activeElement?.getAttribute("role"))),
        ).toBe("combobox");
        yield* settled(
          rowsOf(window),
          (shown) => shown.length === 3 && shown[0]?.rows[0]?.selected === true,
        );
        const groups = yield* rowsOf(window);
        expect(groups.map(({ group }) => group)).toStrictEqual(["Sessions", "Commands", "Pages"]);
        expect(groups[0]?.rows[0]?.selected).toBe(true);
        expect(groups[1]?.rows.map(({ text }) => text)).toStrictEqual(
          expect.arrayContaining([expect.stringContaining("Focus message field")]),
        );
        expect(groups.flatMap(({ rows }) => rows.filter(({ selected }) => selected))).toHaveLength(
          1,
        );
        expect(groups[0]?.rows.map(({ text }) => text)).toStrictEqual(
          expect.arrayContaining([expect.stringContaining("Fix flaky layout test")]),
        );
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        expect(yield* promise(() => textIn(newPage(window).field))).toBe("half a sentence");
        yield* settled(
          promise(() => newPage(window).field.evaluate((e) => e === document.activeElement)),
          (focused) => focused,
        );
        yield* press(window, mod("k"));
        // A key runs after its press returns, so an Escape sent now may come before the box opens and be lost.
        yield* promise(() => boxOf(window).waitFor());
        yield* press(window, "Escape");
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        expect(yield* promise(() => textIn(newPage(window).field))).toBe("half a sentence");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "finds a session by a word of its title with its workspace beside it, shows the Space that holds it instead of opening it again, and runs Toggle sidebar as its key does",
    () =>
      Effect.gen(function* () {
        const { window, layoutId } = yield* openedWith("Fix brittle layout test");
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => sessionRow(window, layoutId).click());
        const section = page.locator(`section[aria-label="Session ${layoutId}"]`);
        yield* promise(() => section.waitFor());
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("brittle"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Sessions" && (shown[0]?.rows.length ?? 0) > 0,
        );
        const groups = yield* rowsOf(window);
        expect(groups[0]?.rows[0]?.text).toContain("harbor");
        yield* press(window, "Enter");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(yield* promise(() => section.count())).toBe(1);
        yield* settled(
          promise(() => inMessage(window, layoutId)),
          (focused) => focused,
        );
        yield* promise(() => page.keyboard.type("typed after the choice"));
        expect(
          yield* promise(() => textIn(section.getByRole("textbox", { name: "Message" }))),
        ).toBe("typed after the choice");

        const toggle = page.getByRole("button", { name: "Toggle sidebar" });
        const before = yield* promise(() => toggle.getAttribute("aria-pressed"));
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("toggle sidebar"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Commands" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* press(window, "Enter");
        yield* settled(
          promise(() => toggle.getAttribute("aria-pressed")),
          (now) => now !== before,
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "shows the group of a user's plugin first, with its rows found by the words typed, and opens the page its item names",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions({ notes: notesPlugin });
        const window = yield* launchWithBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* press(window, mod("k"));
        yield* settled(rowsOf(window), (shown) => shown.length > 0);
        const shots = process.env["PALETTE_SHOTS"];
        const shoot = (name: string) =>
          shots === undefined
            ? Effect.void
            : promise(() => page.screenshot({ path: `${shots}/${name}.png` }));
        yield* shoot("opened-light");
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("tide"));
        yield* settled(
          rowsOf(window),
          (shown) => shown.at(0)?.group === "Notes" && (shown[0]?.rows.length ?? 0) > 0,
        );
        const groups = yield* rowsOf(window);
        expect(groups.map(({ group }) => group)).toStrictEqual(["Notes", "Sessions"]);
        expect(groups[0]?.rows.map(({ text }) => text)).toStrictEqual([
          "Tide tables to printharbor",
        ]);
        yield* shoot("query-light");
        yield* promise(() => page.emulateMedia({ colorScheme: "dark" }));
        yield* shoot("query-dark");
        yield* promise(() => page.emulateMedia({ colorScheme: "light" }));
        yield* press(window, "Enter");
        yield* settled(
          panels(window),
          (shown) => shown[0]?.some((tab) => tab.startsWith("Settings")) === true,
        );
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "finds the sessions the window holds while pico is stopped, in the window that was open and in one that starts then, and says why when it holds none",
    () =>
      Effect.gen(function* () {
        const { home, daemon } = yield* homeWithSessions();
        const userData = yield* tempDir;
        const window = yield* launchWithBox(home.home, userData);
        const { page } = window;
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("layout"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Sessions" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* daemon.stop;
        yield* Effect.sleep("1 second");
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("flaky"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.rows[0]?.text.includes("Fix flaky layout test") === true,
        );
        yield* quit(window);

        const cold = yield* launchWithBox(home.home, userData);
        yield* press(cold, mod("k"));
        yield* promise(() => cold.page.getByRole("combobox", { name: "Search" }).fill("layout"));
        yield* settled(
          rowsOf(cold),
          (shown) => shown[0]?.rows[0]?.text.includes("Fix flaky layout test") === true,
        );
        yield* promise(() => cold.page.getByRole("combobox", { name: "Search" }).fill("settings"));
        yield* settled(rowsOf(cold), (shown) =>
          shown.some(({ group, rows }) => group === "Pages" && rows.length > 0),
        );
        yield* quit(cold);

        const bare = yield* launchWithBox(home.home, yield* tempDir);
        yield* press(bare, mod("k"));
        yield* promise(() => bare.page.getByRole("combobox", { name: "Search" }).fill("layout"));
        yield* promise(() => boxOf(bare).getByText("pico is not connected.").waitFor());
        expect(yield* promise(() => boxOf(bare).getByText("Loading…").count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "draws no empty list and no list without a highlighted row between two letters that both have results",
    () =>
      Effect.gen(function* () {
        const { window } = yield* openedWith("Draft the launch post");
        const { page } = window;
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("l"));
        yield* settled(rowsOf(window), (shown) => shown.length > 1);
        yield* promise(() =>
          page.evaluate(() => {
            const frames: Array<{ query: string; height: number; lit: boolean }> = [];
            Reflect.set(window, "paletteFrames", frames);
            const dialog = document.querySelector("dialog[aria-label=Search]");
            if (dialog === null) throw new Error("no box");
            new MutationObserver(() =>
              frames.push({
                query:
                  document.querySelector<HTMLInputElement>('input[aria-label="Search"]')?.value ??
                  "",
                height:
                  document.querySelector('[role="listbox"]')?.getBoundingClientRect().height ?? 0,
                lit: document.querySelector("[data-highlighted]") !== null,
              }),
            ).observe(dialog, {
              subtree: true,
              childList: true,
              characterData: true,
              attributes: true,
            });
          }),
        );
        yield* promise(() => page.keyboard.type("a"));
        yield* Effect.sleep("500 millis");
        const frames = yield* promise(() =>
          page.evaluate(
            () =>
              Reflect.get(window, "paletteFrames") as Array<{
                query: string;
                height: number;
                lit: boolean;
              }>,
          ),
        );
        const drawn = frames.filter(({ query }) => query === "la");
        expect(drawn.length).toBeGreaterThan(0);
        expect(drawn.every(({ height }) => height > 0)).toBe(true);
        expect(drawn.every(({ lit }) => lit)).toBe(true);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "keeps the focus where the choice puts it, runs New session and a command that fails as their keys do, takes no Enter that confirms a composition, and opens from the sidebar and from a tab",
    () =>
      Effect.gen(function* () {
        const { window, layoutId, layout } = yield* openedWith(
          "Fix shaky layout test",
          "Check the tide tables",
        );
        const { page } = window;
        const input = page.getByRole("combobox", { name: "Search" });
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");

        yield* promise(() => sessionRow(window, layoutId).focus());
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* press(window, "Escape");
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));

        yield* press(window, mod("k"));
        yield* promise(() => input.fill("shaky"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Sessions" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* press(window, "Enter");
        const section = page.locator(`section[aria-label="Session ${layoutId}"]`);
        yield* promise(() => section.waitFor());
        yield* settled(
          promise(() => inMessage(window, layoutId)),
          (focused) => focused,
        );
        yield* promise(() => page.keyboard.type("typed at once"));
        expect(
          yield* promise(() => textIn(section.getByRole("textbox", { name: "Message" }))),
        ).toBe("typed at once");

        yield* promise(() => page.getByRole("tab", { name: layout, exact: true }).focus());
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => input.fill("tables"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Sessions" && (shown[0]?.rows.length ?? 0) > 0,
        );
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Input.imeSetComposition", {
            text: "にほん",
            selectionStart: 3,
            selectionEnd: 3,
          }),
        );
        yield* press(window, "Enter");
        yield* Effect.sleep("500 millis");
        expect(yield* promise(() => boxOf(window).isVisible())).toBe(true);
        yield* promise(() =>
          cdp.send("Input.imeSetComposition", { text: "", selectionStart: 0, selectionEnd: 0 }),
        );
        yield* promise(() => input.fill("new session"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Commands" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* press(window, "Enter");
        yield* promise(() => newPage(window).field.waitFor());

        yield* press(window, mod("k"));
        yield* promise(() => input.fill("start automation"));
        yield* settled(
          rowsOf(window),
          (shown) => shown[0]?.group === "Commands" && (shown[0]?.rows.length ?? 0) > 0,
        );
        yield* press(window, "Enter");
        yield* promise(() => page.getByText("Open an automation to start it.").waitFor());
      }).pipe(Effect.scoped),
    240_000,
  );
});
