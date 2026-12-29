import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import {
  focused,
  homeWithAutomations,
  launchWithKeys,
  message,
  mod,
  openTab,
  press,
  show,
  tabHeader,
} from "../test/keys-home.ts";
import { newSpace, panels, promise, settled, spaces } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";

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
            .locator(`button[title$="${session}"]`)
            .click(),
        );
        yield* settled(
          promise(() => message(window).isVisible()),
          (is) => is,
        );
        for (const entry of ["Automations", "Settings"]) yield* openTab(window, entry);
        expect(yield* show(window)).toBe("Sessions, Automations, Settings * | New session *");
        const wait = promise(() => page.waitForTimeout(500));

        // From a tab of another kind: the session tab shows, and the keys type into its field.
        yield* press(window, mod("l"));
        yield* wait;
        expect(yield* focused(window)).toMatch(/^textarea/u);
        yield* promise(() => page.keyboard.type("hello"));
        expect(yield* promise(() => message(window).inputValue())).toBe("hello");

        // From the tab's title, the text stays and the typing is added at its end.
        yield* promise(() => tabHeader(window, "Settings").click());
        yield* wait;
        yield* press(window, mod("l"));
        yield* wait;
        yield* promise(() => page.keyboard.type(" world"));
        expect(yield* promise(() => message(window).inputValue())).toBe("hello world");

        // From the field itself, neither the text nor the caret changes.
        yield* promise(() => page.keyboard.press("Home"));
        yield* press(window, mod("l"));
        yield* wait;
        yield* promise(() => page.keyboard.type(">"));
        expect(yield* promise(() => message(window).inputValue())).toBe(">hello world");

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
});
