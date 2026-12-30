import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  focused,
  homeWithAutomations,
  keysList,
  launchWithKeys,
  message,
  mod,
  openTab,
  press,
  show,
  tabHeader,
} from "../test/keys-home.ts";
import { fieldValue, newSpace, panels, promise, settled, spaces } from "../test/layout-window.ts";
import { FirstParty, saying } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the key that focuses the message field in the desktop window", (it) => {
  it.effect(
    "put the focus in the message field with Mod+L from a tab of another kind or from the tab's title, keep what is typed in it, and change nothing in a Space with no session",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithAutomations();
        const session = "01KDVDNA006WS0A7AS7VS1T4S2";
        yield* script("pico/loop/create", {
          id: session,
          cwd: `${home.dir}/harbor`,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace: workspace ?? "", session });
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openTab(window, "Sessions");
        yield* promise(() =>
          page
            .getByRole("navigation", { name: "Sessions" })
            .locator(`[title$="${session}"] > button`)
            .click(),
        );
        yield* settled(
          promise(() => message(window).isVisible()),
          (is) => is,
        );
        for (const entry of ["Automations", "Settings"]) yield* openTab(window, entry);
        expect(yield* show(window)).toBe("Sessions, Automations, Settings * | New session *");
        const wait = promise(() => page.waitForTimeout(500));
        const inField = settled(
          focused(window),
          (now) => now?.startsWith("textbox Message") === true,
        );

        // From a tab of another kind: the session tab shows, and the keys type into its field.
        yield* press(window, mod("l"));
        yield* inField;
        yield* promise(() => page.keyboard.type("hello"));
        expect(yield* fieldValue(message(window))).toBe("hello");

        // From the tab's title, the text stays and the typing is added at its end.
        yield* promise(() => tabHeader(window, "Settings").click());
        yield* wait;
        yield* press(window, mod("l"));
        yield* inField;
        yield* promise(() => page.keyboard.type(" world"));
        expect(yield* fieldValue(message(window))).toBe("hello world");

        // From a button inside the tab, and from plain text of it, which the focus leaves for the page.
        yield* promise(() => page.getByRole("button", { name: "Attach images" }).focus());
        yield* press(window, mod("l"));
        yield* inField;
        yield* promise(() => page.keyboard.type("!"));
        expect(yield* fieldValue(message(window))).toBe("hello world!");
        yield* promise(() => page.evaluate(() => (document.activeElement as HTMLElement).blur()));
        expect(yield* focused(window)).toBe("body");
        yield* press(window, mod("l"));
        yield* inField;
        yield* promise(() => page.keyboard.type("?"));
        expect(yield* fieldValue(message(window))).toBe("hello world!?");

        // From the field itself, neither the text nor the caret changes.
        for (const _ of "hello world!?!") yield* promise(() => page.keyboard.press("ArrowLeft"));
        yield* press(window, mod("l"));
        yield* wait;
        yield* promise(() => page.keyboard.type(">"));
        expect(yield* fieldValue(message(window))).toBe(">hello world!?");

        // A dialog holds the key: with the shortcut list open, the tab in use stays.
        yield* promise(() => tabHeader(window, "Settings").click());
        yield* wait;
        const before = yield* show(window);
        yield* press(window, mod("/"));
        yield* promise(() => keysList(window).waitFor());
        yield* press(window, mod("l"));
        yield* wait;
        expect(yield* show(window)).toBe(before);
        expect(yield* promise(() => keysList(window).isVisible())).toBe(true);
        yield* press(window, "Escape");
        yield* settled(
          promise(() => keysList(window).isVisible()),
          (visible) => !visible,
        );

        // A Space with no session tab shows a notice and stays the Space in use.
        yield* newSpace(window);
        yield* settled(spaces(window), (titles) => titles.length === 2);
        yield* press(window, mod("l"));
        yield* promise(() =>
          page.getByText("Open a session to write in it.", { exact: true }).waitFor(),
        );
        expect((yield* spaces(window)).map((title) => title.endsWith(" *"))).toStrictEqual([
          false,
          true,
        ]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "put what is typed after Mod+1 in the field of the session it shows and not in the one of the session it hides",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithAutomations();
        const ids = ["01KDVDNA006WS0A7AS7VS1T4S1", "01KDVDNA006WS0A7AS7VS1T4S2"] as const;
        for (const id of ids) {
          yield* script("pico/loop/create", {
            id,
            cwd: `${home.dir}/harbor`,
            model: { provider: "anthropic", model: "claude-fable-5" },
          });
          yield* script("pico/workspaces/open", { workspace: workspace ?? "", session: id });
        }
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openTab(window, "Sessions");
        const row = (id: string) =>
          page.getByRole("navigation", { name: "Sessions" }).locator(`[title$="${id}"] > button`);
        yield* promise(() => row(ids[0]).click());
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* promise(() => row(ids[1]).click({ modifiers: ["ControlOrMeta"] }));
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const fields = () =>
          promise(() =>
            page.evaluate(() =>
              [
                ...document.querySelectorAll<HTMLElement>(
                  '[data-message-field][aria-label="Message"]',
                ),
              ].map((field) => [...field.children].map((line) => line.textContent).join("\n")),
            ),
          );
        const on = (n: number) =>
          settled(
            promise(() =>
              page.evaluate(
                (at) =>
                  document.activeElement ===
                  document.querySelectorAll('[data-message-field][aria-label="Message"]')[at],
                n,
              ),
            ),
            (is) => is,
          );

        yield* press(window, mod("1"));
        yield* on(0);
        yield* promise(() => page.keyboard.type("hello"));
        expect(yield* fields()).toStrictEqual(["hello", ""]);
        yield* press(window, mod("2"));
        yield* on(1);
        yield* promise(() => page.keyboard.type("dock"));
        expect(yield* fields()).toStrictEqual(["hello", "dock"]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "give a field the caret and the selection across lines it had when a key shows its tab again, and Mod+L brings the focus back to it",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithAutomations();
        const ids = ["01KDVDNA006WS0A7AS7VS1T4S1", "01KDVDNA006WS0A7AS7VS1T4S2"] as const;
        for (const id of ids) {
          yield* script("pico/loop/create", {
            id,
            cwd: `${home.dir}/harbor`,
            model: { provider: "anthropic", model: "claude-fable-5" },
          });
          yield* script("pico/workspaces/open", { workspace: workspace ?? "", session: id });
        }
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openTab(window, "Sessions");
        const row = (id: string) =>
          page.getByRole("navigation", { name: "Sessions" }).locator(`[title$="${id}"] > button`);
        yield* promise(() => row(ids[0]).click());
        yield* settled(panels(window), (shown) => shown.length === 2);
        yield* promise(() => row(ids[1]).click({ modifiers: ["ControlOrMeta"] }));
        yield* settled(panels(window), (shown) => shown[1]?.length === 2);
        const fields = page.locator('[data-message-field][aria-label="Message"]');
        const on = (n: number) =>
          settled(
            promise(() =>
              page.evaluate(
                (at) =>
                  document.activeElement ===
                  document.querySelectorAll('[data-message-field][aria-label="Message"]')[at],
                n,
              ),
            ),
            (is) => is,
          );
        // The selection of the first field as offsets into its text, anchor and focus.
        const selection = promise(() =>
          fields.nth(0).evaluate((element) => {
            const lines = [...element.children];
            const offsetOf = (node: Node | null, offset: number) => {
              const at = lines.findIndex((line) => line.contains(node));
              let before = 0;
              for (const line of lines.slice(0, at)) before += (line.textContent?.length ?? 0) + 1;
              const range = document.createRange();
              range.setStart(lines[at] ?? element, 0);
              range.setEnd(node ?? element, offset);
              return before + range.toString().length;
            };
            const own = getSelection();
            return [
              offsetOf(own?.anchorNode ?? null, own?.anchorOffset ?? 0),
              offsetOf(own?.focusNode ?? null, own?.focusOffset ?? 0),
            ];
          }),
        );

        yield* press(window, mod("1"));
        yield* on(0);
        yield* promise(async () => {
          await page.keyboard.type("one");
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type("two");
          await page.keyboard.press("Shift+Enter");
          await page.keyboard.type("three");
          await fields.nth(0).evaluate((element) => {
            const [first, , last] = [...element.children].map((line) => line.firstChild);
            getSelection()?.setBaseAndExtent(first as Node, 2, last as Node, 3);
          });
        });
        expect(yield* selection).toStrictEqual([2, 11]);

        yield* press(window, mod("2"));
        yield* on(1);
        yield* press(window, mod("1"));
        yield* on(0);
        expect(yield* selection).toStrictEqual([2, 11]);

        yield* promise(() => page.evaluate(() => (document.activeElement as HTMLElement).blur()));
        yield* press(window, mod("l"));
        yield* on(0);
        expect(yield* selection).toStrictEqual([2, 11]);
        yield* promise(() => page.keyboard.type("X"));
        expect(yield* fieldValue(fields.nth(0))).toBe("onXee");
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "show the session of the other Panel from an empty Panel beside it and make no session, and leave the focus where another field has it when a run ends",
    () =>
      Effect.gen(function* () {
        const { home, script, workspace } = yield* homeWithAutomations();
        const session = "01KDVDNA006WS0A7AS7VS1T4S2";
        yield* script("pico/loop/create", {
          id: session,
          cwd: `${home.dir}/harbor`,
          model: { provider: "anthropic", model: "claude-fable-5" },
        });
        yield* script("pico/workspaces/open", { workspace: workspace ?? "", session });
        const window = yield* launchWithKeys(home.home, yield* tempDir);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openTab(window, "Sessions");
        yield* promise(() =>
          page
            .getByRole("navigation", { name: "Sessions" })
            .locator(`[title$="${session}"] > button`)
            .click(),
        );
        yield* settled(panels(window), (shown) => shown.length === 2);
        const count = Effect.map(
          script("pico/transcript/list", {}),
          (list) => (list as ReadonlyArray<unknown>).length,
        );
        const sessions = yield* count;

        // An empty Panel beside the session's: Mod+L shows that session's field and creates nothing.
        yield* promise(() => tabHeader(window, "Sessions").click());
        yield* press(window, mod("w"));
        yield* settled(panels(window), (shown) => shown[0]?.length === 0);
        yield* press(window, mod("l"));
        yield* settled(focused(window), (now) => now?.startsWith("textbox Message") === true);
        yield* promise(() => page.keyboard.type("hello"));
        expect(yield* fieldValue(message(window))).toBe("hello");
        expect(yield* count).toBe(sessions);

        // A run that ends while another field has the focus leaves it there.
        yield* promise(() => page.getByRole("button", { name: "Open a tab" }).first().click());
        yield* promise(() => page.getByRole("menuitem", { name: "Settings", exact: true }).click());
        yield* promise(() => page.getByRole("button", { name: "Space 1", exact: true }).dblclick());
        yield* promise(() => page.keyboard.type("dock"));
        const typing = yield* focused(window);
        yield* script("pico/loop/send", {
          session,
          id: "01KDVDNAZ9GMVY4WV0000000A1",
          text: saying("done"),
        });
        yield* promise(() => page.getByText("done", { exact: true }).waitFor({ timeout: 20_000 }));
        yield* promise(() => page.waitForTimeout(1_000));
        expect(yield* focused(window)).toBe(typing);
        expect(typing).toMatch(/^input/u);
      }).pipe(Effect.scoped),
    240_000,
  );
});
