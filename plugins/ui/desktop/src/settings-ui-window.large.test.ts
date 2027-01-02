import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type { Locator } from "playwright";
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
import { fieldOf } from "../test/settings-fields.ts";
import { FirstParty, paletteOff, picoHomeWith, startDaemon } from "../test/pico.ts";
import { emptyPanel } from "../test/panel-with.ts";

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
        yield* openFromMenu(window, "Settings");
        const roots = page.locator("[data-settings-ui]");
        const here = roots.filter({ visible: true });
        const elsewhere = roots.filter({ visible: false });
        const field = (name: string, within: Locator = roots) => fieldOf(page, name, within);

        const color = field("acme/settings-notes/color");
        yield* promise(() => color.waitFor());
        expect(yield* promise(() => color.evaluate((each) => each.tagName))).toBe("TEXTAREA");
        expect(yield* promise(() => color.inputValue())).toBe('"#ffd166"');

        const retention = field("pico/retention/executionsDays");
        yield* promise(() => retention.fill("45"));
        yield* promise(() => page.reload());
        yield* promise(() => roots.waitFor());
        expect(yield* promise(() => retention.inputValue())).toBe("45");

        yield* newSpace(window);
        yield* openFromMenu(window, "Settings");
        yield* settled(
          promise(() => roots.count()),
          (count) => count === 2,
        );
        yield* promise(() => field("pico/retention/executionsDays", here).fill("46"));
        expect(
          yield* promise(() => field("pico/retention/executionsDays", elsewhere).inputValue()),
        ).toBe("46");
        const second = field("acme/settings-notes/tags#add", here);
        yield* promise(() => second.click());
        expect(
          yield* promise(() => here.evaluate((root) => root.contains(document.activeElement))),
        ).toBe(true);

        yield* promise(() => here.click({ position: { x: 4, y: 200 } }));
        yield* promise(() => page.keyboard.press("Meta+S"));
        yield* promise(() =>
          here.locator("[data-bar] [role=status]").getByText("Saved.").waitFor(),
        );

        const mine = here;
        yield* promise(() => field("pico/retention/executionsDays", here).fill("50"));
        yield* openFromMenu(window, "Sessions");
        yield* settled(panels(window), (shown) =>
          (shown[0] ?? []).some((title) => title.startsWith("Sessions *")),
        );
        yield* promise(() => page.mouse.click(600, 400));
        yield* promise(() => page.keyboard.press("Meta+S"));
        yield* promise(() => page.waitForTimeout(1500));
        yield* promise(() => tabIn(window, "Settings, unsaved changes").click());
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
        yield* openFromMenu(window, "Settings");
        const shown = (selector: string) =>
          Effect.map(shownIn(window), (tab) => tab.locator(selector));
        const field = (name: string) =>
          Effect.map(shownIn(window), (tab) => fieldOf(window.page, name, tab));
        const say = shown("[data-bar] [role=status]");
        const activate = (title: string) =>
          Effect.andThen(
            promise(() => tabIn(window, title).click()),
            settled(panels(window), (all) => (all[0] ?? []).includes(`${title} *`)),
          );
        const sees = (text: string | RegExp, timeout = 30_000) =>
          Effect.flatMap(say, (status) =>
            promise(() => status.getByText(text, { exact: false }).waitFor({ timeout })),
          );
        const seesIn = (tab: Locator, text: string | RegExp, timeout = 30_000) =>
          promise(() =>
            tab
              .locator("[data-bar] [role=status]")
              .getByText(text, { exact: false })
              .waitFor({ timeout }),
          );

        yield* Effect.flatMap(field("pico/retention/executionsDays"), (each) =>
          promise(() => each.fill("77")),
        );
        yield* openFromMenu(window, "Plugins");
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
        const settings = yield* shownIn(window);
        yield* seesIn(settings, "Restarting. 1 unsaved change stays here.");
        yield* startDaemon({ home: home.home, release: home.release, env: home.env });
        yield* seesIn(settings, "pico is back. 1 unsaved change.", 20_000);
        yield* settled(
          promise(() =>
            settings
              .locator("[data-bar] button")
              .evaluateAll((all) => all.map((b) => b.textContent))
              .catch(() => []),
          ),
          (labels) => labels.join() === "Review,Discard,Save",
          "20 seconds",
        );
        yield* seesIn(settings, "1 unsaved change");
        expect(
          yield* promise(() =>
            fieldOf(window.page, "pico/retention/executionsDays", settings).inputValue(),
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
          fieldOf(window.page, "acme/settings-notes/color");
        const settingsOn = (window: typeof first.window) =>
          Effect.gen(function* () {
            yield* openFromMenu(window, "Settings");
            yield* promise(() => color(window).waitFor());
          });
        yield* settingsOn(first.window);
        yield* promise(() => first.window.page.getByRole("radio", { name: "#06d6a0" }).click());
        yield* promise(() => fieldOf(first.window.page, "bar:main").click());
        yield* promise(() => first.window.page.getByText("Saved.").waitFor());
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
        yield* promise(() => fieldOf(second.window.page, "bar:main").click());
        yield* promise(() => second.window.page.getByText("Saved.").waitFor());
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
          emptyPanel(fourth.window).getByRole("button", { name: "Open a tab" }).click(),
        );
        yield* promise(() => chosen(fourth.window, "Sessions").waitFor());
        for (const name of ["Settings", "Plugins"])
          expect(yield* promise(() => chosen(fourth.window, name).count())).toBe(0);
      }).pipe(Effect.scoped),
    240_000,
  );
});
