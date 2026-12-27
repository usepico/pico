import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as PubSub from "effect/PubSub";
import type * as Queue from "effect/Queue";
import { FolderDialog, type ShownTabs } from "@usepico/ui/client";
import * as Page from "@usepico/ui-page/front-end";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";
import type { PageContent } from "@usepico/page-build/page";
import { bridge } from "../../bridge.ts";
import { Closing } from "./closing.ts";
import { LayoutStore } from "./layout-store.ts";
import { folderDialogOver } from "./folder-dialog.ts";
import { type ImportEntry, pagePlugins } from "./plugin-source.ts";
import { fromServerJson } from "./server-file.ts";

export { launchIn, pageWritten } from "../../launch.ts";
export { folderDialogOver } from "./folder-dialog.ts";
export { LayoutStore, type Saved } from "./layout-store.ts";
export { importBeside, type ImportEntry, pagePlugins } from "./plugin-source.ts";
export { fromServerJson } from "./server-file.ts";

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
  readonly importEntry: ImportEntry;
  readonly reload: () => void;
  readonly requests: Queue.Enqueue<Page.OpenRequest>;
  readonly tabs: PubSub.PubSub<ShownTabs>;
}) =>
  Closing.pipe(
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
