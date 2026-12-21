import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as BrowserHost from "effect/ui/html/BrowserHost";
import { launchIn } from "../launch.ts";
import { type Root, showRoots } from "./roots.ts";
import { DeviceDb } from "./service/device-db.ts";
import { FrontEnd } from "./service/front-end.ts";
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

// Shows the shell in #root and below it, in #plugins, a root for each Feature the plugins list in
// their tabs, then one for each of extra.
export const launchWindow = (extra: ReadonlyArray<Root>, importBundle: ImportBundle) => {
  const root = elementById("root");
  const plugins = elementById("plugins");
  Layer.launch(
    Layer.mergeAll(
      BrowserHost.mount(Shell, {}, root),
      Layer.effectDiscard(showRoots(plugins, extra)),
    ).pipe(
      Layer.provide(
        FrontEnd({
          launch: launchIn(location.search),
          origin: location.origin,
          store: DeviceDb(new URL("worker.js", location.href).href),
          importBundle,
        }),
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
