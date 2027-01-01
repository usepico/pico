// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled, tabIn } from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the colors of a 900 KB file in the text view of pico/files-ui", (it) => {
  it.effect(
    "colors the last lines of a file the highlighter needs many slices for",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const body = `${Array.from({ length: 32_000 }, (_, at) => `export const line${at} = ${at};`).join("\n")}\nexport const lastLine = "end"; // tail\n`;
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/long.ts`, body);
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([{ label: "Long", path: `${data}/long.ts` }]),
        );
        yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        yield* promise(() => tabIn(window, 0, "me/files-demo/demo").click());
        yield* promise(() => page.getByRole("button", { name: "Long", exact: true }).click());
        const pane = page.locator(
          '[role=region][tabindex="0"][aria-label="long.ts"] >> visible=true',
        );
        yield* promise(() => pane.getByTestId("files-ui/text").waitFor());
        yield* promise(() =>
          pane.evaluate((each) => {
            each.scrollTop = each.scrollHeight;
          }),
        );
        const tail = yield* promise(() =>
          pane
            .getByTestId("files-ui/chunk")
            .filter({ hasText: "lastLine" })
            .evaluate(async (chunk) => {
              const until = performance.now() + 20_000;
              while (chunk.querySelector("span") === null && performance.now() < until)
                await new Promise((resolve) => requestAnimationFrame(resolve));
              return [...chunk.querySelectorAll("span")].map((each) => each.textContent?.trim());
            }),
        );
        expect(tail).toContain("export");
        expect(tail).toContain('"end"');
        expect(yield* promise(() => pane.getByTestId("files-ui/text").textContent())).toBe(body);
      }).pipe(Effect.scoped),
    240_000,
  );
});
