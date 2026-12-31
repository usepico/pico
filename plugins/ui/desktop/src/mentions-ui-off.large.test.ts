// @effect-diagnostics nodeBuiltinImport:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { mkdir, writeFile } from "node:fs/promises";
import { tempDir } from "@usepico/kernel/testing";
import { BuiltApp, shownOnLinux } from "../test/electron.ts";
import { filesDemo } from "../test/files-ui-plugin.ts";
import { launch, openFromMenu, panels, promise, settled, tabIn } from "../test/layout-window.ts";
import { enabled } from "../test/mentions-window.ts";
import { FirstParty, picoHomeWith, startDaemon } from "../test/pico.ts";
import { written } from "../test/user-plugins.ts";

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the file and folder pages of pico/files-ui with a plugin its mentions use turned off", (it) => {
  for (const off of ["@usepico/mentions-ui", "@usepico/mentions", "@usepico/files-tools"]) {
    it.effect(
      `open a text file and a folder with ${off} off`,
      () =>
        Effect.gen(function* () {
          const home = yield* picoHomeWith(enabled(off, false));
          const data = `${home.dir}/data`;
          yield* Effect.promise(async () => {
            await mkdir(`${data}/folder`, { recursive: true });
            await writeFile(`${data}/note.txt`, "first line\nsecond line");
            await writeFile(`${data}/folder/inside.txt`, "inside");
          });
          yield* written(
            home.home,
            "files-demo",
            filesDemo([
              { label: "Text", path: `${data}/note.txt` },
              { label: "Folder", path: `${data}/folder` },
            ]),
          );
          const { report } = yield* startDaemon(home);
          expect(report).toMatch(new RegExp(`^${off} .* off +disabled in pico\\.toml$`, "mu"));
          expect(report).toMatch(/^@me\/files-demo +me\/files-demo +on$/mu);
          const window = yield* launch(home.home, yield* tempDir);
          yield* shownOnLinux(window);
          const { page } = window;
          yield* settled(panels(window), (shown) => shown.length === 1);
          yield* openFromMenu(window, 0, "me/files-demo/demo");
          const press = (name: string) =>
            promise(() => page.getByRole("button", { name, exact: true }).click());
          yield* press("Text");
          yield* promise(() => page.getByText("second line").waitFor({ timeout: 15_000 }));
          yield* promise(() => tabIn(window, 0, "me/files-demo/demo").click());
          yield* press("Folder");
          yield* promise(() =>
            page
              .getByRole("list", { name: "Entries" })
              .getByRole("button", { name: /^inside\.txt/u })
              .waitFor({ timeout: 15_000 }),
          );
          console.warn(`RUN pages with ${off} off: text file and folder shown`);
        }).pipe(Effect.scoped),
      240_000,
    );
  }
});
