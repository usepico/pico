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
})("the desktop app's own window", (it) => {
  it.effect(
    "opens the page pico built, and refuses app://pico/<id>/main.js, preload.cjs and package.json, which that page's folder holds",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const page = yield* BarePage;
        yield* putPage(home, page, []);
        yield* startServer(home, serverDir, [
          daemonOf(Effect.succeed({ page: page.id, plugins: [], restricted: null })),
        ]);
        const window = yield* openApp(yield* BuiltApp, {
          userData: yield* tempDir,
          args: ["--home", home],
          env: envWith(yield* tempDir),
        });
        yield* Effect.promise(() =>
          window.page.getByTestId("ui-desktop/space-strip").waitFor({ timeout: 15_000 }),
        );
        const statuses = yield* Effect.promise(() =>
          window.page.evaluate(
            async ([id, names]) => {
              const statusOf = async (name: string) =>
                // @effect-diagnostics-next-line globalFetch:off -- the window's own page asks its own origin, as it loads its files
                [name, (await fetch(`/${id}/${name}`)).status] as const;
              return Promise.all((names ?? []).map(statusOf));
            },
            [page.id, ["page.js", "main.js", "preload.cjs", "package.json"]] as const,
          ),
        );
        expect(statuses).toStrictEqual([
          ["page.js", 200],
          ["main.js", 404],
          ["preload.cjs", 404],
          ["package.json", 404],
        ]);
      }).pipe(Effect.scoped),
    120_000,
  );
});
