import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { readFile } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

const users = `
[plugins."@acme/settings-notes"]
enabled = true

[plugins."@acme/color-ui"]
enabled = true

[plugins."@acme/setup-throws"]
enabled = true
`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the Settings and Plugins tabs of the desktop window", (it) => {
  it.effect(
    "saves several settings in one press, refuses a wrong one at its row, draws a named type with the control another plugin supplies, switches a plugin in pico.toml, and keeps what is unsaved over a reload",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith(users);
        yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "Settings");
        const field = (name: string) => page.locator(`[data-field="${name}"]`).first();
        const say = page.locator("[data-bar] [role=status]");
        const retention = field("pico/retention/executionsDays");

        yield* promise(() => retention.fill("30"));
        yield* promise(() => field("acme/settings-notes/sort").selectOption("oldest"));
        yield* promise(() => page.getByRole("radio", { name: "#ef476f" }).click());
        yield* promise(() => say.getByText("3 unsaved changes").waitFor());
        yield* promise(() => field("bar:main").click());
        yield* promise(() => page.getByText("Saved.").waitFor());
        yield* promise(() => page.reload());
        yield* promise(() => page.locator("[data-settings-ui]").first().waitFor());
        expect(yield* promise(() => retention.inputValue())).toBe("30");
        expect(yield* promise(() => field("acme/settings-notes/sort").inputValue())).toBe(
          '"oldest"',
        );
        expect(
          yield* promise(() =>
            page.getByRole("radio", { name: "#ef476f" }).getAttribute("aria-checked"),
          ),
        ).toBe("true");

        yield* promise(() => retention.fill(""));
        yield* promise(() => field("bar:main").click());
        yield* promise(() => say.getByText("Nothing was saved. 1 setting needs a fix.").waitFor());
        expect(yield* promise(() => retention.getAttribute("aria-invalid"))).toBe("true");
        yield* promise(() => retention.fill("45"));
        yield* promise(() => page.reload());
        yield* promise(() => page.locator("[data-settings-ui]").first().waitFor());
        expect(yield* promise(() => retention.inputValue())).toBe("45");
        yield* openFromMenu(window, 0, "Plugins");
        const shown = page.locator("[data-settings-ui]:visible");
        yield* promise(() => page.getByText("Off: its setup failed").waitFor());
        yield* promise(() => field("plugin:@usepico/fold").uncheck());
        yield* promise(() => shown.locator('[data-field="bar:main"]').click());
        yield* promise(() =>
          shown
            .locator("[data-bar] [role=status]")
            .getByText("1 change applies after a restart.")
            .waitFor(),
        );
        expect(yield* readFile(`${home.home}/user/pico.toml`)).toContain(
          '[plugins."@usepico/fold"]\nenabled = false',
        );
        expect(
          yield* promise(() => page.locator('[data-field="plugin:@usepico/ui"]').count()),
        ).toBe(0);
      }).pipe(Effect.scoped),
    180_000,
  );
});
