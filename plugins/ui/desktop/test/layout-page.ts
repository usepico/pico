// The window's page with hooks for a test: it counts each build of a plugin's layer and records
// how many todo lists the window still shows when one closes, it lets the test write the stored
// layout of the window's home, and it lets the test make every later write of the window's own take longer, or
// never end.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Predicate from "effect/Predicate";
import { UiPlugin } from "@usepico/ui/client";
import { homeKeys, launchIn } from "@usepico/ui-desktop/front-end";
import { launchWindow } from "@usepico/ui-desktop/window";
import { deviceDb, importInPage } from "@usepico/ui-page/browser";

interface Layers {
  readonly builds: number;
  readonly todoListsAtClose: ReadonlyArray<number>;
}

export interface Hooks {
  readonly layers: Layers;
  readonly setStoredLayout: (value: string) => Promise<void>;
  readonly delayWrites: (millis: number | "forever") => void;
}

const layers = { builds: 0, todoListsAtClose: new Array<number>() };

let delay: number | "forever" = 0;

const counted = (exports: unknown) =>
  Predicate.hasProperty(exports, "default") && UiPlugin.isDefined(exports.default)
    ? {
        ...exports,
        default: {
          ...exports.default,
          // Built after the plugin's own layer, so it is the first to close.
          features: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => {
                layers.builds += 1;
              }),
              () =>
                Effect.sync(() => {
                  layers.todoListsAtClose.push(
                    document.querySelectorAll('section[aria-label="Todos"]').length,
                  );
                }),
            ),
          ).pipe(Layer.provideMerge(exports.default.features)),
        },
      }
    : exports;

launchWindow({
  importBundle: (text) => Effect.map(importInPage(text), counted),
  store: Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      const services = yield* Effect.context();
      const hooks: Hooks = {
        layers,
        setStoredLayout: (value) =>
          Effect.runPromiseWith(services)(
            store.set(`${homeKeys(launchIn(location.search))}pico/ui/layout`, value),
          ),
        delayWrites: (millis) => {
          delay = millis;
        },
      };
      Object.assign(globalThis, { hooks });
      return KeyValueStore.KeyValueStore.of({
        ...store,
        set: (key, value) =>
          delay === "forever"
            ? Effect.never
            : Effect.delay(store.set(key, value), `${delay} millis`),
      });
    }),
  ).pipe(Layer.provide(deviceDb)),
});
