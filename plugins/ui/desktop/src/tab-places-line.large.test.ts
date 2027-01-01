// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const open = (at: string, withLine: boolean) =>
  Effect.gen(function* () {
    const home = yield* picoHomeWith();
    const data = `${home.dir}/data`;
    yield* Effect.promise(async () => {
      await mkdir(data, { recursive: true });
      await writeFile(
        `${data}/sample.csv`,
        Array.from({ length: 600 }, (_, i) => `row ${i + 1},data`).join("\n"),
      );
    });
    const demo = filesDemo([
      {
        label: "Line 400",
        path: `${data}/sample.csv`,
        ...(withLine ? { line: { from: 400, to: 400 } } : {}),
      },
    ]);
    yield* written(home.home, "files-demo", {
      ...demo,
      "src/ui.ts": (demo["src/ui.ts"] ?? "").replace('where: "tab"', `where: "tab", at: ${at}`),
    });
    yield* startDaemon(home);
    const win = yield* launch(home.home, yield* tempDir);
    const page = win.page;
    yield* settled(panels(win), (shown) => shown.length === 1);
    yield* openFromMenu(win, 0, "me/files-demo/demo");
    yield* promise(() => page.getByRole("button", { name: "Line 400", exact: true }).click());
    const region = page.locator('[role=region][aria-label="sample.csv"][tabindex="0"]');
    yield* promise(() => region.waitFor({ timeout: 30000 }));
    const top = () => promise(() => region.evaluate((el) => el.scrollTop));
    const radio = (name: string) =>
      page.getByRole("radiogroup", { name: "Shown by" }).getByRole("radio", { name });
    return { page, region, top, radio };
  });

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("a request for a line in a tab that shows a file", (it) => {
  it.effect(
    "goes to the line once, and a view switch afterwards shows where the reader scrolled to",
    () =>
      Effect.gen(function* () {
        const { page, region, top, radio } = yield* open("{ line: { from: 400, to: 400 } }", true);
        const line = yield* settled(top(), (at) => at > 3000, "20 seconds");
        yield* promise(async () => {
          await region.hover();
          await page.mouse.wheel(0, -900);
        });
        yield* settled(top(), (at) => at < line - 800, "20 seconds");
        yield* Effect.sleep("1 second");
        const before = yield* top();
        yield* promise(() => radio("me/files-demo").click());
        yield* promise(() => page.getByRole("table", { name: "columns" }).waitFor());
        yield* promise(() => radio("pico/files-ui").click());
        yield* promise(() => region.waitFor());
        yield* Effect.sleep("1 second");
        expect(before).toBeGreaterThan(1000);
        expect(Math.abs((yield* top()) - before)).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "does not go to the line again when the person picks the view that is already shown",
    () =>
      Effect.gen(function* () {
        const { page, region, top, radio } = yield* open("{ line: { from: 400, to: 400 } }", true);
        const line = yield* settled(top(), (at) => at > 3000, "20 seconds");
        yield* promise(async () => {
          await region.hover();
          await page.mouse.wheel(0, -900);
        });
        yield* settled(top(), (at) => at < line - 800, "20 seconds");
        yield* Effect.sleep("1 second");
        const before = yield* top();
        yield* promise(() => radio("pico/files-ui").click());
        yield* Effect.sleep("2 seconds");
        expect(before).toBeGreaterThan(1000);
        expect(Math.abs((yield* top()) - before)).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "goes to the line that only the request names, not the tab's props",
    () =>
      Effect.gen(function* () {
        const { top } = yield* open("{ line: { from: 400, to: 400 } }", false);
        yield* settled(top(), (at) => at > 3000, "20 seconds");
      }).pipe(Effect.scoped),
    600_000,
  );

  it.effect(
    "ignores a request whose place is not a line",
    () =>
      Effect.gen(function* () {
        const { top } = yield* open('{ line: "400" }', false);
        yield* Effect.sleep("3 seconds");
        expect(yield* top()).toBe(0);
      }).pipe(Effect.scoped),
    600_000,
  );
});
