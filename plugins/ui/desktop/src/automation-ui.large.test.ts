import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { panels, pickSidebar, promise, settled, shownIn } from "../test/layout-window.ts";
import { panelWithout } from "../test/panel-with.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the automation pages of the desktop window", (it) => {
  it.effect(
    "list an automation, start an execution through its form, go on by themselves when pico restarts, and stop it after a second press",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@acme/automations"]\nenabled = true\n');
        const first = yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* pickSidebar(window, "Automations");
        const list = page.getByRole("navigation", { name: "Automations" });
        yield* promise(() => list.getByRole("region", { name: "acme/automations" }).waitFor());
        yield* promise(() => list.getByRole("button", { name: "check" }).click());
        yield* settled(panels(window), (shown) => shown.length === 1);

        yield* promise(() =>
          page
            .getByTestId("automation-ui/open-form")
            .and(page.getByRole("button", { name: "Start", exact: true }))
            .click(),
        );
        const start = page
          .getByTestId("automation-ui/start")
          .and(page.getByRole("button", { name: "Start", exact: true }));
        yield* promise(() => start.click());
        yield* settled(
          promise(() =>
            page.getByText("Please fill out this field.").filter({ visible: true }).count(),
          ),
          (count) => count === 2,
        );
        yield* promise(() => page.getByLabel("repo", { exact: true }).fill("acme/shop"));
        yield* promise(() => page.getByLabel("pr", { exact: true }).fill("7"));
        yield* promise(() => start.click());
        yield* settled(panels(window), (shown) => shown.length === 2);
        const execution = yield* shownIn(window, panelWithout(window, "check"));
        yield* promise(() => execution.getByRole("button", { name: "Stop" }).waitFor());
        yield* promise(() => page.getByText("the checks run").waitFor());

        yield* first.stop;
        yield* promise(() =>
          execution.getByText("pico is not connected.", { exact: false }).waitFor(),
        );
        expect(
          yield* promise(() =>
            execution.getByRole("button", { name: "Stop" }).getAttribute("aria-disabled"),
          ),
        ).toBe("true");
        yield* startDaemon(home);
        yield* promise(() =>
          page.waitForFunction(() => document.querySelector('[class*="away"]') === null),
        );
        expect(yield* promise(() => page.getByText("the checks run").count())).toBe(1);

        const stop = page.getByRole("button", { name: /^(Stop|Press again to stop)$/ });
        yield* promise(() => stop.click());
        expect(yield* promise(() => stop.innerText())).toBe("Press again to stop");
        yield* promise(() => stop.click());
        yield* promise(() =>
          execution.getByRole("status").filter({ hasText: "Interrupted" }).waitFor(),
        );
      }).pipe(Effect.scoped),
    180_000,
  );

  it.effect(
    "turn the crons of an automation off and on with a switch that pico answers",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith('[plugins."@acme/automations"]\nenabled = true\n');
        yield* startDaemon(home);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home.home],
          env: envWith(yield* tempDir),
        });
        const { page } = window;
        yield* pickSidebar(window, "Automations");
        const list = page.getByRole("navigation", { name: "Automations" });
        yield* promise(() => list.getByRole("button", { name: "check" }).click());
        yield* settled(panels(window), (shown) => shown.length === 1);
        const panel = yield* shownIn(window);
        const crons = panel.getByRole("switch", { name: "Scheduled runs" });
        const next = panel.getByText(/^Next .+\(.+\)$/u);
        yield* promise(() => crons.waitFor());
        expect(yield* promise(() => crons.isChecked())).toBe(true);
        yield* promise(() => next.waitFor());
        yield* promise(() => crons.click());
        yield* promise(() => page.getByText("Scheduled runs are off").waitFor());
        expect(yield* promise(() => crons.isChecked())).toBe(false);
        expect(yield* promise(() => page.getByText("0 4 * * *").count())).toBe(1);
        yield* promise(() => crons.click());
        yield* promise(() => next.waitFor());
        expect(yield* promise(() => crons.isChecked())).toBe(true);
      }).pipe(Effect.scoped),
    180_000,
  );
});
