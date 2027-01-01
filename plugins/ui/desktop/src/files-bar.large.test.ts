// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, realpath, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import {
  launch,
  openFromMenu,
  panels,
  pickSidebar,
  promise,
  settled,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const name = `${"quarterly-harbor-inspection-notes-".repeat(2)}final-copy-for-the-board-2024.both`;

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the bar of the file page on a narrow screen", (it) => {
  it.effect(
    "keeps a long name, three views and the button inside the bar at 390 px wide, with and without the sidebar",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const file = yield* Effect.promise(async () => {
          const dir = `${await realpath(home.dir)}/data`;
          await mkdir(dir, { recursive: true });
          await writeFile(`${dir}/${name}`, "a,b\n1,2\n");
          return `${dir}/${name}`;
        });
        yield* written(home.home, "files-demo", filesDemo([{ label: "Long", path: file }]));
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        yield* promise(() => page.getByRole("button", { name: "Long", exact: true }).click());
        yield* promise(() => page.getByRole("heading", { name, exact: true }).waitFor());
        yield* promise(() =>
          window.app.evaluate(({ BrowserWindow }) => {
            const [first] = BrowserWindow.getAllWindows();
            first?.setMinimumSize(100, 100);
            first?.setSize(390, 760);
          }),
        );
        const bar = page.getByTestId("files-ui/bar");
        const button = page.getByTestId("files-ui/open-in-bar");
        const measure = () =>
          promise(() =>
            bar.evaluate((element) => {
              const box = element.getBoundingClientRect();
              const outside = [
                ...element.querySelectorAll(
                  '[data-testid="files-ui/open-in-bar"], [role="radiogroup"]',
                ),
              ].filter((each) => {
                const rect = each.getBoundingClientRect();
                return rect.right > box.right + 0.5 || rect.left < box.left - 0.5;
              });
              return {
                client: element.clientWidth,
                scroll: element.scrollWidth,
                views: document.querySelectorAll('[role="radio"]').length,
                outside: outside.map(
                  (each) => each.getAttribute("data-testid") ?? each.getAttribute("role") ?? "",
                ),
              };
            }),
          );
        const overlaps = () =>
          promise(() =>
            bar.evaluate((element) => {
              const parts = [
                ...element.querySelectorAll(
                  'ol > li > button, ol > li > h2, [role="radiogroup"], [data-testid="files-ui/open-in-bar"]',
                ),
              ]
                .map((each) => ({
                  label: each.getAttribute("aria-label") ?? each.textContent ?? "",
                  rect: each.getBoundingClientRect(),
                }))
                .filter(({ rect }) => rect.width > 0);
              const found: Array<string> = [];
              parts.forEach((a, i) =>
                parts.slice(i + 1).forEach((b) => {
                  const x =
                    Math.min(a.rect.right, b.rect.right) - Math.max(a.rect.left, b.rect.left);
                  const y =
                    Math.min(a.rect.bottom, b.rect.bottom) - Math.max(a.rect.top, b.rect.top);
                  if (x > 1 && y > 1) found.push(`${a.label} / ${b.label}`);
                }),
              );
              return {
                found,
                more: parts.some((part) => part.label === "Folders above"),
              };
            }),
          );
        const fits = (widths: {
          client: number;
          scroll: number;
          views: number;
          outside: Array<string>;
        }) => {
          expect(widths.views).toBe(3);
          expect(widths.scroll).toBeLessThanOrEqual(widths.client);
          expect(widths.outside).toStrictEqual([]);
        };
        yield* promise(() => button.waitFor());
        yield* settled(
          measure(),
          (widths) => widths.client > 0 && widths.client < 400 && widths.views === 3,
        );
        fits(yield* measure());
        const closed = yield* overlaps();
        expect(closed.more).toBe(true);
        expect(closed.found).toStrictEqual([]);
        yield* promise(() => page.getByRole("button", { name: "Folders above" }).click());
        yield* promise(() => page.getByRole("list", { name: "Folders above" }).waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* pickSidebar(window, "Sessions");
        yield* promise(() => page.waitForTimeout(500));
        yield* promise(() => button.waitFor());
        fits(yield* measure());
        expect((yield* overlaps()).found).toStrictEqual([]);
      }),
    240_000,
  );
});
