// The window's page with roots beside those the plugins list in their tabs: a second TodoList, a
// TodoItem with props of the wrong shape, and a Feature no plugin provides. It counts each build of
// a plugin's layer, and records how many TodoList roots the window still shows when one closes.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Predicate from "effect/Predicate";
import { importInPage, launchWindow } from "@usepico/ui-desktop/window";

export interface Layers {
  readonly builds: number;
  readonly todoListsAtClose: ReadonlyArray<number>;
}

const layers = { builds: 0, todoListsAtClose: new Array<number>() };
Object.assign(globalThis, { layers });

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
                  document.querySelectorAll('#plugins section[aria-label="Todos"]').length,
                );
              }),
          ),
        ).pipe(Layer.provideMerge(exports.layer)),
      }
    : exports;

launchWindow(
  [
    { feature: "acme/todo/list", props: {} },
    { feature: "acme/todo/item", props: { sesion: 1 } },
    { feature: "pico/nobody/x", props: {} },
  ],
  (text) => Effect.map(importInPage(text), counted),
);
