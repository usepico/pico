// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import {
  closeTab,
  launch,
  openFromMenu,
  panels,
  promise,
  settled,
  tabIn,
} from "../test/layout-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

const away =
  "pico is not connected. This is the copy kept on this device and may not be the latest.";
const head =
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16"><rect width="16" height="16" fill="#3a7"/>';
const svg = () => {
  const pad = 5 * 1024 * 1024 - head.length - "<!---->".length - "</svg>".length;
  return `${head}<!--${"x".repeat(pad)}-->` + "</svg>";
};

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "10 minutes",
})("a 5 MiB SVG", (it) => {
  it.effect(
    "keeps the text view's copy and the picture view's copy apart",
    () =>
      Effect.gen(function* () {
        const home = yield* picoHomeWith();
        const data = `${home.dir}/data`;
        const text = svg();
        expect(Buffer.byteLength(text)).toBe(5 * 1024 * 1024);
        yield* Effect.promise(async () => {
          await mkdir(data, { recursive: true });
          await writeFile(`${data}/big.svg`, text);
        });
        yield* written(
          home.home,
          "files-demo",
          filesDemo([{ label: "big.svg", path: `${data}/big.svg` }]),
        );
        const daemon = yield* startDaemon(home);
        const window = yield* launch(home.home, yield* tempDir);
        yield* shownOnLinux(window);
        const { page } = window;
        yield* settled(panels(window), (shown) => shown.length === 1);
        yield* openFromMenu(window, 0, "me/files-demo/demo");
        const demo = tabIn(window, 0, "me/files-demo/demo");
        const open = Effect.andThen(
          promise(() => demo.click()),
          promise(() => page.getByRole("button", { name: "big.svg", exact: true }).click()),
        );
        const picture = page.locator('img[alt="big.svg"]');
        const source = page
          .locator('[role=region][aria-label="big.svg"][tabindex="0"]')
          .getByText("<rect", { exact: false });
        const switcher = page.getByRole("radiogroup", { name: "Shown by" });
        const viaText = promise(() =>
          switcher.getByRole("radio", { name: "pico/files-ui · text" }).click(),
        );
        yield* open;
        yield* promise(() => picture.waitFor({ timeout: 30_000 }));
        yield* viaText;
        yield* promise(() => source.first().waitFor({ timeout: 30_000 }));
        yield* Effect.sleep("3 seconds");
        yield* closeTab(window, source.first());
        yield* daemon.stop;
        yield* open;
        yield* promise(() => picture.waitFor({ timeout: 30_000 }));
        yield* promise(() => page.getByText(away).first().waitFor({ timeout: 30_000 }));
        yield* viaText;
        yield* promise(() => source.first().waitFor({ timeout: 30_000 }));
        yield* promise(() => page.getByText(away).first().waitFor({ timeout: 30_000 }));
        expect(yield* promise(() => page.getByText("Available when connected").count())).toBe(0);
      }).pipe(Effect.scoped),
    600_000,
  );
});
