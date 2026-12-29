// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { appendFile, mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panel,
  panels,
  promise,
  settled,
  showsPanels,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const lines = Array.from({ length: 200 }, (_, at) => `line ${at + 1}`).join("\n");

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the pages of pico/files-ui in the desktop window", (it) => {
  it.effect(
    "show a text file at its lines, move through a folder in one tab and open a file in a new one, offer a plugin's viewer that follows the disk and goes back to the built-in one, and stop following in a hidden tab",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        yield* Effect.promise(async () => {
          await mkdir(`${data}/folder/sub`, { recursive: true });
          await writeFile(`${data}/big.txt`, lines);
          await writeFile(`${data}/folder/a.txt`, "a");
          await writeFile(`${data}/folder/sub/inner.txt`, "inner");
          await writeFile(`${data}/x.csv`, "a,b\n1,2\n");
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([
            { label: "Text", path: `${data}/big.txt`, line: { from: 62, to: 72 } },
            { label: "Folder", path: `${data}/folder` },
            { label: "Table", path: `${data}/x.csv` },
          ]),
        );
        const { report } = yield* startDaemon(home);
        expect(report).toMatch(/^@me\/files-demo +me\/files-demo +on$/mu);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const press = (name: string) =>
          promise(() => page.getByRole("button", { name, exact: true }).click());

        yield* press("Text");
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt *"]]);
        const mark = page.locator("[data-lines]");
        yield* promise(() => mark.waitFor());
        expect(yield* promise(() => mark.getAttribute("data-lines"))).toBe("62-72");
        yield* settled(
          promise(() =>
            mark.evaluate((each) => {
              const pane = each.closest("[role=region]")?.getBoundingClientRect();
              const box = each.getBoundingClientRect();
              return pane !== undefined && box.top >= pane.top && box.bottom <= pane.bottom;
            }),
          ),
          (inView) => inView,
        );

        yield* promise(() => demo.click());
        yield* press("Folder");
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "folder *"]]);
        const rows = page.getByRole("list", { name: "Entries" });
        yield* promise(() => rows.getByRole("button", { name: /^sub/u }).click());
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "sub *"]]);
        yield* promise(() => rows.getByRole("button", { name: /^inner\.txt/u }).click());
        yield* showsPanels(window, [["me/files-demo/demo", "big.txt", "sub", "inner.txt *"]]);

        yield* promise(() => demo.click());
        yield* press("Table");
        yield* showsPanels(window, [
          ["me/files-demo/demo", "big.txt", "sub", "inner.txt", "x.csv *"],
        ]);
        const table = page.getByRole("table", { name: "columns" });
        yield* promise(() => table.waitFor());
        const switcher = page.getByRole("radiogroup", { name: "Shown by" });
        expect(yield* promise(() => switcher.getByRole("radio").allInnerTexts())).toStrictEqual([
          "me/files-demo",
          "pico/files-ui",
        ]);
        yield* promise(() => switcher.getByRole("radio", { name: "pico/files-ui" }).click());
        yield* promise(() =>
          page.locator('[role=region][aria-label="x.csv"][tabindex="0"]').waitFor(),
        );
        expect(yield* promise(() => table.count())).toBe(0);
        yield* promise(() => switcher.getByRole("radio", { name: "me/files-demo" }).click());

        yield* Effect.promise(() => appendFile(`${data}/x.csv`, "3,4\n"));
        yield* promise(() => table.getByRole("cell", { name: "4" }).waitFor({ timeout: 5_000 }));

        yield* closeTab(window, table);
        yield* promise(() => demo.click());
        yield* press("Table");
        yield* promise(() => table.waitFor());
        expect(
          yield* promise(() => switcher.getByRole("radio", { checked: true }).innerText()),
        ).toBe("me/files-demo");

        yield* promise(() => tabIn(window, 0, "sub").click());
        yield* Effect.promise(() => appendFile(`${data}/x.csv`, "5,6\n"));
        yield* Effect.sleep("2 seconds");
        expect(
          yield* promise(() =>
            page.locator("table[aria-label=columns]").evaluate((each) => each.textContent),
          ),
        ).toBe("ab1234");
        yield* promise(() => tabIn(window, 0, "x.csv").click());
        yield* promise(() => table.getByRole("cell", { name: "6" }).waitFor({ timeout: 5_000 }));
        expect(yield* promise(() => panel(window, 0).count())).toBe(1);
        expect(yield* panels(window)).toHaveLength(1);
      }).pipe(Effect.scoped),
    240_000,
  );
});
