import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Theme } from "@usepico/ui/client";
import type { ImportBundle, OpenRequest } from "@usepico/ui-page/front-end";
import { registerColors, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { launchIn } from "../launch.ts";
import { showLayout } from "./layout/spaces.ts";
import { FrontEnd } from "./service/front-end.ts";
import { Shell } from "./view/shell.ts";

const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

// Shows pico/ui's default theme at once, then the Spaces, Panels and tabs in #layout, the shell's
// status in #root, and the theme and stylesheets of the plugins.
export const launchWindow = ({
  importBundle,
  store,
}: {
  readonly importBundle: ImportBundle;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
}) => {
  const root = elementById("root");
  const layout = elementById("layout");
  registerColors();
  const written = writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.map(Queue.unbounded<OpenRequest>(), (requests) =>
        Layer.mergeAll(
          BrowserHost.mount(Shell, {}, root),
          Layer.effectDiscard(showLayout(layout, requests)),
          Layer.effectDiscard(showTheme(document.documentElement, written)),
        ).pipe(
          Layer.provide(
            FrontEnd({
              launch: launchIn(location.search),
              origin: location.origin,
              store,
              importBundle,
              requests,
            }),
          ),
        ),
      ),
    ),
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        root.textContent = `pico could not start: ${Cause.pretty(cause)}`;
      }),
    ),
    Effect.runFork,
  );
};
