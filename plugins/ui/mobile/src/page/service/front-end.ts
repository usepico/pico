import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as Queue from "effect/Queue";
import * as Page from "@usepico/ui-page/front-end";
import { homeKeys } from "@usepico/ui-page/launch";
import { fromHomeFile, launchFrom, type ReadHomeFile } from "./home-file.ts";
import { StackStore } from "./stack-store.ts";

export { type ReadHomeFile } from "./home-file.ts";

export const FrontEnd = ({
  readHomeFile,
  store,
  importBundle,
  requests,
}: {
  readonly readHomeFile: ReadHomeFile;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
  readonly importBundle: Page.ImportBundle;
  readonly requests: Queue.Enqueue<Page.OpenRequest>;
}) =>
  Layer.unwrap(
    Effect.map(launchFrom(readHomeFile), (launch) => {
      const keyPrefix = homeKeys(launch);
      return Layer.merge(
        StackStore.layer(keyPrefix),
        Page.FrontEnd({
          source: fromHomeFile(launch, readHomeFile),
          keyPrefix,
          importBundle,
          requests,
        }),
      );
    }),
  ).pipe(Layer.provide(store));
