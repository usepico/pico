import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp, quit } from "../test/electron.ts";
import { writeFile } from "@usepico/ui-page/testing";
import {
  chosen,
  newSpace,
  openFromMenu,
  panels,
  shownIn,
  tabIn,
  promise,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";

const notesOnly = `
[plugins."@acme/settings-notes"]
enabled = true
`;

const launched = (toml: string) =>
  Effect.flatMap(picoHomeWith(paletteOff + toml), (home) => launchedOn(home));

const launchedOn = (home: Effect.Success<ReturnType<typeof picoHomeWith>>) =>
  Effect.gen(function* () {
    const daemon = yield* startDaemon(home);
    const window = yield* openApp(yield* BuiltApp, {
      userData: yield* tempDir,
      args: ["--home", home.home],
      env: envWith(yield* tempDir),
    });
    yield* settled(panels(window), (shown) => shown.length === 1);
    return { home, daemon, window, release: home.release };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the Settings and Plugins tabs of the desktop window, in more cases", (it) => {
  it.effect(
    "keeps an edit made at once before a reload, draws a named type with no plugin for it as JSON, shares unsaved changes between two Settings tabs, and saves with Cmd+S from an empty spot of the tab only while it is the active one",
    () =>
      Effect.gen(function* () {
        const { window } = yield* launched(notesOnly);
        const { page } = window;
        yield* openFromMenu(window, 0, "Settings");
        const roots = page.locator("[data-settings-ui]");
        const field = (name: string, at = 0) => page.locator(`[data-field="${name}"]`).nth(at);

        const color = field("acme/settings-notes/color");
        yield* promise(() => color.waitFor());
        expect(yield* promise(() => color.evaluate((each) => each.tagName))).toBe("TEXTAREA");
        expect(yield* promise(() => color.inputValue())).toBe('"#ffd166"');

        const retention = field("pico/retention/executionsDays");
        yield* promise(() => retention.fill("45"));
        yield* promise(() => page.reload());
        yield* promise(() => roots.first().waitFor());
        expect(yield* promise(() => retention.inputValue())).toBe("45");

        yield* newSpace(window);
        yield* openFromMenu(window, 0, "Settings");
        yield* settled(
          promise(() => roots.count()),
          (count) => count === 2,
        );
        yield* promise(() => field("pico/retention/executionsDays", 1).fill("46"));
        expect(yield* promise(() => field("pico/retention/executionsDays", 0).inputValue())).toBe(
          "46",
        );
        const second = field("acme/settings-notes/tags#add", 1);
        yield* promise(() => second.click());
        expect(
          yield* promise(() =>
            page.evaluate(
              () =>
                document.activeElement?.closest("[data-settings-ui]") ===
                document.querySelectorAll("[data-settings-ui]")[1],
            ),
          ),
        ).toBe(true);

        yield* promise(() => roots.nth(1).click({ position: { x: 4, y: 200 } }));
        yield* promise(() => page.keyboard.press("Meta+S"));
        yield* promise(() => page.getByText("Saved.").first().waitFor());

        const mine = page.locator("[data-settings-ui]").nth(1);
        yield* promise(() => field("pico/retention/executionsDays", 1).fill("50"));
        yield* openFromMenu(window, 0, "Sessions");
        yield* settled(panels(window), (shown) =>
          (shown[0] ?? []).some((title) => title.startsWith("Sessions *")),
        );
        yield* promise(() => page.mouse.click(600, 400));
        yield* promise(() => page.keyboard.press("Meta+S"));
        yield* promise(() => page.waitForTimeout(1500));
        yield* promise(() => tabIn(window, 0, "Settings, unsaved changes").click());
        yield* promise(() =>
          mine.locator("[data-bar] [role=status]").getByText("1 unsaved change").waitFor(),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "says that pico is back after a restart that loads another page, with the unsaved change still there and offered for Save",
    () =>
      Effect.gen(function* () {
        const { home, window, daemon } = yield* launched(notesOnly);
        yield* openFromMenu(window, 0, "Settings");
        const shown = (selector: string) =>
          Effect.map(shownIn(window, 0), (tab) => tab.locator(selector));
        const field = (name: string) => shown(`[data-field="${name}"]`);
        const say = shown("[data-bar] [role=status]");
        const activate = (title: string) =>
          Effect.andThen(
            promise(() => tabIn(window, 0, title).click()),
            settled(panels(window), (all) => (all[0] ?? []).includes(`${title} *`)),
          );
        const sees = (text: string | RegExp, timeout = 30_000) =>
          Effect.flatMap(say, (status) =>
            promise(() => status.getByText(text, { exact: false }).waitFor({ timeout })),
          );

        yield* Effect.flatMap(field("pico/retention/executionsDays"), (each) =>
          promise(() => each.fill("77")),
        );
        yield* openFromMenu(window, 0, "Plugins");
        yield* Effect.flatMap(field("plugin:@usepico/mermaid-ui"), (each) =>
          promise(() => each.uncheck()),
        );
        yield* Effect.flatMap(field("bar:main"), (each) => promise(() => each.click()));
        yield* sees("1 change applies after a restart.");
        yield* activate("Settings, unsaved changes");
        yield* sees("1 unsaved change");
        yield* activate("Plugins");
        yield* Effect.flatMap(field("bar:main"), (each) => promise(() => each.click()));
        yield* sees("Restarting.");
        yield* daemon.stop;
        yield* activate("Settings, unsaved changes");
        yield* sees("Restarting. 1 unsaved change stays here.");
        yield* startDaemon({ home: home.home, release: home.release, env: home.env });
        yield* sees("pico is back. 1 unsaved change.", 20_000);
        yield* settled(
          Effect.flatMap(shown("[data-bar] button"), (buttons) =>
            promise(() => buttons.evaluateAll((all) => all.map((b) => b.textContent))),
          ),
          (labels) => labels.join() === "Review,Discard,Save",
          "20 seconds",
        );
        yield* sees("1 unsaved change");
        expect(
          yield* Effect.flatMap(field("pico/retention/executionsDays"), (each) =>
            promise(() => each.inputValue()),
          ),
        ).toBe("77");
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "shows the Color another plugin draws as JSON once that plugin is off, saves it there, and has the same value in the plugin's control when it is on again, while a plugin turned off leaves no Settings and no Plugins entry",
    () =>
      Effect.gen(function* () {
        const toml = `${notesOnly}
[plugins."@acme/color-ui"]
enabled = true
`;
        const first = yield* launched(toml);
        const { home } = first;
        const file = `${home.home}/user/pico.toml`;
        const color = (window: typeof first.window) =>
          window.page.locator('[data-field="acme/settings-notes/color"]').first();
        const settingsOn = (window: typeof first.window) =>
          Effect.gen(function* () {
            yield* openFromMenu(window, 0, "Settings");
            yield* promise(() => color(window).waitFor());
          });
        yield* settingsOn(first.window);
        yield* promise(() => first.window.page.getByRole("radio", { name: "#06d6a0" }).click());
        yield* promise(() => first.window.page.locator('[data-field="bar:main"]').first().click());
        yield* promise(() => first.window.page.getByText("Saved.").first().waitFor());
        yield* quit(first.window);
        yield* first.daemon.stop;

        yield* writeFile(
          file,
          `${notesOnly}
[plugins."@acme/color-ui"]
enabled = false
`,
        );
        const second = yield* launchedOn(home);
        yield* settingsOn(second.window);
        expect(yield* promise(() => color(second.window).evaluate((each) => each.tagName))).toBe(
          "TEXTAREA",
        );
        expect(yield* promise(() => color(second.window).inputValue())).toBe('"#06d6a0"');
        yield* promise(() => color(second.window).fill('"#abc"'));
        yield* promise(() => second.window.page.locator('[data-field="bar:main"]').first().click());
        yield* promise(() => second.window.page.getByText("Saved.").first().waitFor());
        yield* quit(second.window);
        yield* second.daemon.stop;

        yield* writeFile(file, toml);
        const third = yield* launchedOn(home);
        yield* settingsOn(third.window);
        const radios = third.window.page.getByRole("radio");
        expect(yield* promise(() => radios.count())).toBe(3);
        expect(
          yield* promise(() => radios.evaluateAll((all) => all.map((each) => each.ariaChecked))),
        ).toStrictEqual(["false", "false", "false"]);
        yield* quit(third.window);
        yield* third.daemon.stop;

        yield* writeFile(
          file,
          `${notesOnly}
[plugins."@usepico/settings-ui"]
enabled = false
`,
        );
        const fourth = yield* launchedOn(home);
        yield* promise(() =>
          fourth.window.page
            .locator(".dv-groupview:not(.dv-edge-group)")
            .first()
            .getByRole("button", { name: "Open a tab" })
            .click(),
        );
        yield* promise(() =>
          fourth.window.page
            .getByRole("option")
            .or(fourth.window.page.getByRole("menuitem"))
            .first()
            .waitFor(),
        );
        for (const name of ["Settings", "Plugins"])
          expect(yield* promise(() => chosen(fourth.window, name).count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );
});
