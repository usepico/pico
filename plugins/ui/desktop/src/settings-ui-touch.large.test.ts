import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { fieldOf } from "../test/settings-fields.ts";
import { openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { missed, sweep, table } from "../test/touch-sweep.ts";

const notesOnly = `
[plugins."@acme/settings-notes"]
enabled = true
`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "3 minutes",
})("the Settings and Plugins tabs of the desktop window on a phone's width", (it) => {
  for (const { width, scrollbar } of [
    { width: 390, scrollbar: 0 },
    { width: 375, scrollbar: 15 },
  ])
    it.effect(
      `takes a touch on every control of both pages at its middle, 21 px above and 21 px below it, and shows the whole old value of a row, at ${width} px with a ${scrollbar} px scrollbar`,
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith(notesOnly);
          yield* startDaemon(home);
          const window = yield* openApp(yield* BuiltApp, {
            userData: yield* tempDir,
            args: ["--home", home.home],
            env: envWith(yield* tempDir),
          });
          const { page } = window;
          yield* settled(panels(window), (shown) => shown.length === 1);
          yield* openFromMenu(window, 0, "Settings");
          yield* promise(() =>
            window.app.evaluate(
              ({ BrowserWindow }, wide) =>
                BrowserWindow.getAllWindows()[0]?.setContentSize(wide, 800),
              width,
            ),
          );
          yield* promise(() => page.waitForFunction((wide) => innerWidth === wide, width));
          if (scrollbar > 0)
            yield* promise(() =>
              page.addStyleTag({
                content: `[data-settings-ui] [class*=pane]::-webkit-scrollbar { width: ${scrollbar}px; }`,
              }),
            );
          const cdp = yield* promise(() => page.context().newCDPSession(page));
          yield* promise(() =>
            cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
          );
          const shown = page.locator("[data-settings-ui]:visible");
          const status = shown.locator("[data-bar] [role=status]");
          const field = (name: string) => fieldOf(page, name, shown);
          const retention = field("pico/retention/executionsDays");
          yield* promise(() => retention.waitFor());

          const tables: Array<string> = [];
          const swept = (title: string) =>
            Effect.gen(function* () {
              const rows = yield* promise(() => sweep(page));
              tables.push(`${title}\n${table(rows)}`);
              expect([title, missed(rows)]).toStrictEqual([title, []]);
              expect(rows.length).toBeGreaterThan(0);
            });

          const old = page.getByRole("button", { name: /^Undo Days to keep executions/ });
          const oldIsWhole = promise(() =>
            old.locator("s").evaluate((each) => {
              const button = each.closest("button")?.getBoundingClientRect();
              const name = each.closest("button")?.parentElement?.getBoundingClientRect();
              return {
                text: each.textContent,
                icon: (() => {
                  const icon = each
                    .closest("button")
                    ?.querySelector("svg")
                    ?.getBoundingClientRect();
                  return icon !== undefined && icon.width > 0 && button !== undefined
                    ? icon.right <= button.right + 0.5
                    : false;
                })(),
                ellipsis: each.clientWidth < each.scrollWidth,
                whole: each.clientWidth >= each.scrollWidth,
                inside:
                  button !== undefined && name !== undefined && button.right <= name.right + 0.5,
              };
            }),
          );
          const saveOf = (days: string) =>
            Effect.gen(function* () {
              yield* promise(() => retention.fill(days));
              yield* promise(() => field("bar:main").click());
              yield* promise(() => status.getByText("Saved.").waitFor());
            });
          // The old value is 90, then 69, then 3650, each in the row it left.
          yield* promise(() => retention.fill("69"));
          expect(yield* oldIsWhole).toMatchObject({
            text: "90",
            whole: true,
            icon: true,
            inside: true,
          });
          yield* saveOf("69");
          yield* promise(() => retention.fill("3650"));
          expect(yield* oldIsWhole).toMatchObject({
            text: "69",
            whole: true,
            icon: true,
            inside: true,
          });
          yield* saveOf("3650");
          yield* promise(() => retention.fill("69"));
          expect(yield* oldIsWhole).toMatchObject({
            text: "3650",
            whole: true,
            icon: true,
            inside: true,
          });
          yield* saveOf("1234567890123456");
          yield* promise(() => retention.fill("69"));
          expect(yield* oldIsWhole).toMatchObject({
            text: "1234567890123456",
            ellipsis: true,
            icon: true,
            inside: true,
          });
          yield* swept("settings, one change, one row to reset");
          yield* promise(() => field("find").fill("days"));
          yield* swept("settings, searched");
          yield* promise(() => field("find").fill(""));
          yield* promise(() => field("bar:review").click());
          yield* swept("settings, review open");
          yield* promise(() => field("bar:review").click());

          yield* promise(() => retention.fill(""));
          yield* promise(() =>
            page.evaluate(() => {
              const pane = document.querySelector("[data-settings-ui] [class*=pane]");
              const find = document.querySelector("[data-settings-ui] [class*=find]");
              const row = document.querySelector('[data-field="pico/retention/executionsDays"]');
              if (pane === null || find === null || row === null) return;
              pane.scrollTop +=
                row.getBoundingClientRect().top - find.getBoundingClientRect().bottom - 10;
            }),
          );
          yield* promise(() => field("bar:main").click());
          yield* promise(() => status.getByText("Nothing was saved.").waitFor());
          const clear = yield* promise(() =>
            page.evaluate(() => {
              const top = (selector: string) =>
                document.querySelector(selector)?.getBoundingClientRect() ?? null;
              const label = [...document.querySelectorAll("[data-settings-ui] label")].find(
                (each) => each.textContent === "Days to keep executions",
              );
              const input = document.querySelector('[data-field="pico/retention/executionsDays"]');
              return {
                label: label?.getBoundingClientRect().top ?? null,
                field: input?.getBoundingClientRect().bottom ?? null,
                find: top("[data-settings-ui] [class*=find]")?.bottom ?? null,
                bar: top("[data-bar]")?.top ?? null,
              };
            }),
          );
          expect(clear.label).toBeGreaterThanOrEqual(clear.find ?? Infinity);
          expect(clear.field).toBeLessThanOrEqual(clear.bar ?? 0);
          yield* promise(() => retention.fill("69"));
          yield* promise(() => field("find").fill("zzzz"));
          yield* swept("settings, nothing found");
          yield* promise(() => field("find").fill(""));

          yield* openFromMenu(window, 0, "Plugins");
          yield* promise(() => field("plugin:@usepico/mermaid-ui").waitFor());
          yield* promise(() => field("plugin:@usepico/mermaid-ui").uncheck());
          yield* swept("plugins, one switched off");
          yield* promise(() => field("bar:main").click());
          yield* promise(() => status.getByText("1 change applies after a restart.").waitFor());
          yield* swept("plugins, waiting for a restart");
          console.warn(tables.join("\n\n"));
        }).pipe(Effect.scoped),
      180_000,
    );
});
