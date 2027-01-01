import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { type Beside, picoHome } from "@usepico/ui-page/testing";
import { BuiltApp, quit, type Window } from "../test/electron.ts";
import { launch, panels, promise, settled, statusOf, texts } from "../test/layout-window.ts";
import { Fixtures, startPico } from "../test/plugins.ts";

// What the + menu of the window's one Panel offers, once it offers anything.
const offered = (window: Window) =>
  Effect.gen(function* () {
    yield* settled(panels(window), (shown) => shown.length === 1);
    yield* promise(() => window.page.getByRole("button", { name: "Open a tab" }).click());
    const items = window.page.getByRole("menuitem").filter({ visible: true });
    yield* settled(
      promise(() => items.count()),
      (count) => count > 0,
    );
    return yield* texts(items);
  });

layer(Layer.mergeAll(BuiltApp.layer, Fixtures.layer), {
  excludeTestServices: true,
  timeout: "2 minutes",
})("two pico homes in one device database", (it) => {
  it.effect(
    "shows, opened on a home whose pico is stopped, the plugins that home's window ran last and none of the other home's, though the other home's window ran since",
    () =>
      Effect.gen(function* () {
        const userData = yield* tempDir;
        const { ui, todo, fallbackUi } = yield* Fixtures;
        const a = yield* picoHome;
        const b = yield* picoHome;
        const ranOnce = (
          { home, serverDir }: typeof a,
          plugins: ReadonlyArray<Beside>,
        ): Effect.Effect<ReadonlyArray<string>, never, BuiltApp | Fixtures> =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* startPico(home, serverDir, plugins);
              const window = yield* launch(home, userData);
              const items = yield* offered(window);
              yield* quit(window);
              return items;
            }),
          );
        const openedStopped = (home: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const window = yield* launch(home, userData);
              yield* settled(statusOf(window), (status) => status === "Disconnected");
              const items = yield* offered(window);
              yield* quit(window);
              return items;
            }),
          );
        const ofA = ["acme/todo/list"];
        const ofB = ["acme/fallback-ui/failing", "acme/fallback-ui/missing"];
        expect(yield* ranOnce(a, [ui, todo])).toStrictEqual(ofA);
        expect(yield* ranOnce(b, [ui, fallbackUi])).toStrictEqual(ofB);
        expect(yield* openedStopped(b.home)).toStrictEqual(ofB);
        expect(yield* openedStopped(a.home)).toStrictEqual(ofA);
      }).pipe(Effect.scoped),
    120_000,
  );
});
