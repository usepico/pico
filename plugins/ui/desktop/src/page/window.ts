import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { launchIn } from "../launch.ts";
import { showLayout } from "./layout/spaces.ts";
import { DeviceDb } from "./service/device-db.ts";
import { FrontEnd } from "./service/front-end.ts";
import type { OpenRequest } from "./service/layout.ts";
import type { ImportBundle } from "./service/plugins.ts";
import { Shell } from "./view/shell.ts";

export const importInPage: ImportBundle = (text) =>
  Effect.acquireUseRelease(
    Effect.sync(() => URL.createObjectURL(new Blob([text], { type: "text/javascript" }))),
    (url) => Effect.tryPromise({ try: (): Promise<unknown> => import(url), catch: String }),
    (url) => Effect.sync(() => URL.revokeObjectURL(url)),
  );

const elementById = (id: string) => {
  const element = document.getElementById(id);
  if (element === null) throw new Error(`index.html has no #${id} element`);
  return element;
};

export const deviceDb = () => DeviceDb(new URL("worker.js", location.href).href);

// Shows the Spaces, Panels and tabs in #layout and the shell's status in #root.
export const launchWindow = ({
  importBundle,
  store,
}: {
  readonly importBundle: ImportBundle;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
}) => {
  const root = elementById("root");
  const layout = elementById("layout");
  Layer.launch(
    Layer.unwrap(
      Effect.map(Queue.unbounded<OpenRequest>(), (requests) =>
        Layer.mergeAll(
          BrowserHost.mount(Shell, {}, root),
          Layer.effectDiscard(showLayout(layout, requests)),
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
