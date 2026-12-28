import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { panels, pickSidebar, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the automation page of the desktop window on a phone's width", (it) => {
  it.effect(
    "takes a touch on the switch of its crons at its middle, 21 px above and 21 px below it, at 390 px",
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
        yield* promise(() => page.getByRole("button", { name: "Toggle sidebar" }).click());
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) =>
            BrowserWindow.getAllWindows()[0]?.setContentSize(390, 800),
          ),
        );
        yield* promise(() => page.waitForFunction(() => innerWidth === 390));
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const crons = page.getByRole("switch", { name: "Scheduled runs" });
        yield* promise(() => crons.waitFor());
        const touched = yield* promise(() =>
          crons.evaluate((each) => {
            each.scrollIntoView({ block: "center" });
            const box = each.getBoundingClientRect();
            const x = box.left + box.width / 2;
            const y = box.top + box.height / 2;
            const lands = (at: number) => {
              const hit = document.elementFromPoint(x, at);
              return (
                hit !== null &&
                (each.contains(hit) || hit.closest("label")?.contains(each) === true)
              );
            };
            return { middle: lands(y), above: lands(y - 21), below: lands(y + 21) };
          }),
        );
        expect(touched).toStrictEqual({ middle: true, above: true, below: true });
      }).pipe(Effect.scoped),
    180_000,
  );
});
