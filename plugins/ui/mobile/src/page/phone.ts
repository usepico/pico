import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { Theme } from "@usepico/ui/client";
import type { ImportBundle, OpenRequest } from "@usepico/ui-page/front-end";
import { registerColors, showTheme, writeTokens } from "@usepico/ui-page/theme";
import { FrontEnd, type ReadHomeFile } from "./service/front-end.ts";
import { showStack } from "./stack/pages.ts";
import { Status } from "./view/status.ts";

const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

// Shows pico/ui's default theme at once, then the stack of pages under the bar, the connection's status,
// and the theme and stylesheets of the plugins.
export const launchPhone = ({
  readHomeFile,
  importBundle,
  store,
}: {
  readonly readHomeFile: ReadHomeFile;
  readonly importBundle: ImportBundle;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
}) => {
  const [bar, status, pages] = [elementById("bar"), elementById("status"), elementById("pages")];
  registerColors();
  const written = writeTokens(document.documentElement, Theme.defaults);
  Layer.launch(
    Layer.unwrap(
      Effect.map(Queue.unbounded<OpenRequest>(), (requests) =>
        Layer.mergeAll(
          BrowserHost.mount(Status, {}, status),
          Layer.effectDiscard(showStack({ bar, pages }, requests)),
          Layer.effectDiscard(showTheme(document.documentElement, written)),
        ).pipe(Layer.provide(FrontEnd({ readHomeFile, store, importBundle, requests }))),
      ),
    ),
  ).pipe(
    Effect.catchCause((cause) =>
      Effect.sync(() => {
        pages.textContent = `pico could not start: ${Cause.pretty(cause)}`;
      }),
    ),
    Effect.runFork,
  );
};
