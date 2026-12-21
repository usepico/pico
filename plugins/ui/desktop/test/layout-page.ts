// The window's page with two hooks for a test: it counts each build of a plugin's layer and records
// how many todo lists the window still shows when one closes, and it lets the test write a row of
// the device database.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Predicate from "effect/Predicate";
import { deviceDb, importInPage, launchWindow } from "@usepico/ui-desktop/window";

export interface Layers {
  readonly builds: number;
  readonly todoListsAtClose: ReadonlyArray<number>;
}

export interface Hooks {
  readonly layers: Layers;
  readonly setStored: (key: string, value: string) => Promise<void>;
}

const layers = { builds: 0, todoListsAtClose: new Array<number>() };

const counted = (exports: unknown) =>
  Predicate.hasProperty(exports, "layer") && Layer.isLayer(exports.layer)
    ? {
        ...exports,
        // Built after the plugin's own layer, so it is the first to close.
        layer: Layer.effectDiscard(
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
        ).pipe(Layer.provideMerge(exports.layer)),
      }
    : exports;

launchWindow({
  importBundle: (text) => Effect.map(importInPage(text), counted),
  store: deviceDb().pipe(
    Layer.tap((context) =>
      Effect.sync(() => {
        const store = Context.get(context, KeyValueStore.KeyValueStore);
        const hooks: Hooks = {
          layers,
          setStored: (key, value) => Effect.runPromise(store.set(key, value)),
        };
        Object.assign(globalThis, { hooks });
      }),
    ),
  ),
});
