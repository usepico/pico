import * as Layer from "effect/Layer";
import type * as PubSub from "effect/PubSub";
import type * as Queue from "effect/Queue";
import { FolderDialog, OpenFile, type ShownTabs } from "@usepico/ui/client";
import * as Page from "@usepico/ui-page/front-end";
import { homeKeys, type Launch } from "@usepico/ui-page/launch";
import type { PageContent } from "@usepico/page-build/page";
import { bridge } from "../../bridge.ts";
import { Closing } from "./closing.ts";
import { LayoutStore } from "./layout-store.ts";
import { folderDialogOver } from "./folder-dialog.ts";
import { openFileOver } from "./open-file.ts";
import { pagePlugins } from "./plugin-source.ts";
import { fromServerJson } from "./server-file.ts";

export { launchIn, pageWritten } from "../../launch.ts";
export { folderDialogOver } from "./folder-dialog.ts";
export { openFileOver } from "./open-file.ts";
export { LayoutStore, type Saved } from "./layout-store.ts";
export { pagePlugins } from "./plugin-source.ts";
export { importBeside, type ImportEntry } from "@usepico/ui-page/front-end";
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
  readonly importEntry: Page.ImportEntry;
  readonly reload: () => void;
  readonly requests: Queue.Enqueue<Page.OpenRequest>;
  readonly tabs: PubSub.PubSub<ShownTabs>;
}) => {
  const exposed = Reflect.get(globalThis, bridge);
  return Closing.pipe(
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
    Layer.provideMerge(Page.PlacesLive(homeKeys(launch))),
    Layer.provide([
      store,
      Layer.succeed(FolderDialog, folderDialogOver(exposed)),
      Layer.succeed(OpenFile, openFileOver(exposed)),
    ]),
  );
};
