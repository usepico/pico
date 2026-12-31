import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { picoHome, startServer } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { BarePage, daemonOf, putPage } from "../test/page.ts";

layer(Layer.merge(BuiltApp.layer, BarePage.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("the code font of the desktop window", (it) => {
  it.effect(
    "is loaded within 5 s of launch, before any code is shown",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const { id } = yield* BarePage;
        yield* putPage(home, yield* BarePage, []);
        yield* startServer(home, serverDir, [daemonOf(Effect.succeed({ page: id, plugins: [] }))]);
        const { page } = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        const faces = () =>
          page.evaluate(() => [...document.fonts].map((face) => `${face.family}:${face.status}`));
        yield* Effect.promise(() =>
          page.waitForFunction(
            () =>
              [...document.fonts].some(
                (face) => face.family === "Geist Mono" && face.status === "loaded",
              ),
            null,
            { timeout: 5_000 },
          ),
        );
        expect(yield* Effect.promise(faces)).toContain("Geist Mono:loaded");
      }).pipe(Effect.scoped),
    120_000,
  );
});
