import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as PubSub from "effect/PubSub";
import type * as Queue from "effect/Queue";
import * as Random from "effect/Random";
import { FolderDialog, type ShownTabs } from "@usepico/ui/client";
import * as Page from "@usepico/ui-page/front-end";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";
import type { PageContent } from "@usepico/page-build/page";
import { bridge } from "../../bridge.ts";
import { Probe, probeKey, WriteProbe } from "../api.ts";
import { Closing } from "./closing.ts";
import { LayoutStore } from "./layout-store.ts";
import { folderDialogOver } from "./folder-dialog.ts";
import { pagePlugins } from "./plugin-source.ts";
import { fromServerJson } from "./server-file.ts";

export { launchIn, pageWritten } from "../../launch.ts";
export { folderDialogOver } from "./folder-dialog.ts";
export { LayoutStore, type Saved } from "./layout-store.ts";
export { pagePlugins } from "./plugin-source.ts";
export { importBeside, type ImportEntry } from "@usepico/ui-page/front-end";
export { fromServerJson } from "./server-file.ts";

const probe = Probe.toLayer(
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    return () =>
      store.get(probeKey).pipe(
        Effect.map((value) => value ?? null),
        Effect.mapError((error) => error.message),
      );
  }),
);

const writeProbe = WriteProbe.toLayer(
  Effect.gen(function* () {
    const store = yield* KeyValueStore.KeyValueStore;
    return () =>
      Random.nextIntBetween(0, 0xffffffff).pipe(
        Effect.flatMap((n) => store.set(probeKey, n.toString(16).padStart(8, "0"))),
        Effect.mapError((error) => error.message),
      );
  }),
);

export const FrontEnd = ({
  launch,
  origin,
  store,
  content,
  importEntry,
  reload,
  requests,
  tabs,
}: {
  readonly launch: Launch;
  readonly origin: string;
  readonly store: Page.DeviceStore;
  readonly content: PageContent;
  readonly importEntry: Page.ImportEntry;
  readonly reload: () => void;
  readonly requests: Queue.Enqueue<Page.OpenRequest>;
  readonly tabs: PubSub.PubSub<ShownTabs>;
}) =>
  Layer.mergeAll(probe, writeProbe, Closing).pipe(
    Layer.provideMerge(
      Page.FrontEnd({
        source: fromServerJson(launch, origin),
        keyPrefix: homeKeys(launch),
        plugins: pagePlugins({ content, origin, importEntry, reload }),
        requests,
        tabs,
      }),
    ),
    Layer.provideMerge(LayoutStore.layer(launch)),
    Layer.provide([
      store,
      Layer.succeed(FolderDialog, folderDialogOver(Reflect.get(globalThis, bridge))),
    ]),
  );
