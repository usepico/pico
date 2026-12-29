import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { mod, press } from "../test/keys-home.ts";
import {
  newSpace,
  panels,
  pickSidebar,
  promise,
  sessionRow,
  settled,
  spaces,
} from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import {
  boxOf,
  homeWithSessions,
  launchWithBox,
  notesPlugin,
  rowsOf,
  sessions,
} from "../test/palette-home.ts";
import { FirstParty } from "../test/pico.ts";

const [layoutId] = sessions.layout;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "4 minutes",
})("the search box of the desktop window", (it) => {
  it.effect(
    "opens on Mod+K from a message field with the focus in it, lists sessions, commands and pages, and closes on the same key with the focus and the text back",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* press(window, mod("n"));
        yield* promise(() => newPage(window).field.fill("half a sentence"));
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor());
        expect(
          yield* promise(() => page.evaluate(() => document.activeElement?.getAttribute("role"))),
        ).toBe("combobox");
        const groups = yield* rowsOf(window);
        expect(groups.map(({ group }) => group)).toStrictEqual(["Sessions", "Commands", "Pages"]);
        expect(groups[0]?.rows[0]?.selected).toBe(true);
        expect(groups[0]?.rows.map(({ text }) => text)).toStrictEqual(
          expect.arrayContaining([expect.stringContaining("Fix flaky layout test")]),
        );
        yield* press(window, mod("k"));
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        expect(yield* promise(() => newPage(window).field.inputValue())).toBe("half a sentence");
        expect(
          yield* promise(() => newPage(window).field.evaluate((e) => e === document.activeElement)),
        ).toBe(true);
        yield* press(window, mod("k"));
        yield* press(window, "Escape");
        yield* promise(() => boxOf(window).waitFor({ state: "hidden" }));
        expect(yield* promise(() => newPage(window).field.inputValue())).toBe("half a sentence");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "finds a session by a word of its title with its workspace beside it, shows the Space that holds it instead of opening it again, and runs Toggle sidebar as its key does",
    () =>
      Effect.gen(function* () {
        const { home } = yield* homeWithSessions();
        const window = yield* launchWithBox(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => sessionRow(window, layoutId).click());
        const section = page.locator(`section[aria-label="Session ${layoutId}"]`);
        yield* promise(() => section.waitFor());
        yield* newSpace(window);
        yield* settled(spaces(window), (shown) => shown.at(-1)?.endsWith("*") === true);
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("layout"));
        yield* settled(rowsOf(window), (shown) => shown[0]?.group === "Sessions");
        const groups = yield* rowsOf(window);
        expect(groups[0]?.rows[0]?.text).toContain("harbor");
        yield* press(window, "Enter");
        yield* settled(spaces(window), (shown) => shown[0]?.endsWith("*") === true);
        expect(yield* promise(() => section.count())).toBe(1);
        yield* settled(
          promise(() =>
            page.evaluate(
              (id) =>
                document.activeElement?.closest(".dv-tab") != null ||
                document.activeElement?.closest(`[aria-label="Session ${id}"]`) != null,
              layoutId,
            ),
          ),
          (focused) => focused,
        );

        const toggle = page.getByRole("button", { name: "Toggle sidebar" });
        const before = yield* promise(() => toggle.getAttribute("aria-pressed"));
        yield* press(window, mod("k"));
        yield* promise(() => page.getByRole("combobox", { name: "Search" }).fill("toggle sidebar"));
        yield* settled(rowsOf(window), (shown) => shown[0]?.group === "Commands");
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
        yield* settled(rowsOf(window), (shown) => shown.at(0)?.group === "Notes");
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
});
