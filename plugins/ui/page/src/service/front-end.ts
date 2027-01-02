import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as KeyValueStore from "effect/persistence/KeyValueStore";
import type * as PubSub from "effect/PubSub";
import type * as Queue from "effect/Queue";
import type * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import type { ShownTabs } from "@usepico/ui/client";
import { LinesLive } from "@usepico/ui/lines-live";
import { type ConnectionState, ConnectionStatus } from "../api.ts";
import { Connection, type ConnectionSource, type Link } from "./connection.ts";
import { CopyStore } from "./copies/copy-store.ts";
import { DaemonLive } from "./daemon.ts";
import { DraftStore } from "./drafts/draft-store.ts";
import { DraftsLive } from "./drafts/drafts.ts";
import { EntriesLive } from "./entries/entries.ts";
import { LayoutLive, type OpenRequest } from "./layout.ts";
import type { Leaving } from "./leaving.ts";
import { ShellCommandsLive } from "./contributions/shell-commands.ts";
import { NewTabListenersLive } from "./contributions/new-tab-listeners.ts";
import { ShellOpenersLive } from "./contributions/shell-openers.ts";
import { OpenRequestsLive } from "./contributions/open-requests.ts";
import { Plugins } from "./plugins.ts";
import type { PluginSource } from "./plugin-source.ts";
import { TabsLive } from "./tabs.ts";

export { HostId } from "@usepico/device-channel";
export { chooseFeatures } from "./chosen.ts";
export { Connection, type ConnectionSource } from "./connection.ts";
export { CopyStore } from "./copies/copy-store.ts";
export { DaemonLive } from "./daemon.ts";
export { DraftStore } from "./drafts/draft-store.ts";
export { DraftsLive } from "./drafts/drafts.ts";
export { EntriesLive } from "./entries/entries.ts";
export { LayoutLive, type OpenRequest } from "./layout.ts";
export { Leaving } from "./leaving.ts";
export { PlaceStore, PlacesLive } from "./places/place-store.ts";
export { loopback } from "./loopback.ts";
export {
  type Credential,
  pairThrough,
  relayed,
  budgeted,
  type Budget,
  type RelayFailure,
  type HostRoute,
} from "./relay.ts";
export { ShellCommands, ShellCommandsLive } from "./contributions/shell-commands.ts";
export { ShellOpeners, ShellOpenersLive } from "./contributions/shell-openers.ts";
export { OpenRequests, OpenRequestsLive } from "./contributions/open-requests.ts";
export { type Plugin, Plugins } from "./plugins.ts";
export {
  makeNewTabListeners,
  newTabIn,
  NewTabListeners,
  NewTabListenersLive,
} from "./contributions/new-tab-listeners.ts";
export {
  firstOpenIn,
  PresetFailed,
  presetsOf,
  type ReadyPreset,
  stillLoading,
} from "./contributions/presets.ts";
export {
  type ImportEntry,
  importBeside,
  type Listed,
  listedFrom,
  notLoaded,
  PluginSource,
} from "./plugin-source.ts";
export { shownTabs, TabsLive, tellTabs } from "./tabs.ts";

// What a shell provides the front end with: the layer deviceDb makes.
export type DeviceStore = Layer.Layer<
  KeyValueStore.KeyValueStore | SqlClient.SqlClient | Leaving,
  unknown
>;

const stateOf = (link: Link): ConnectionState =>
  link._tag === "Connected" ? { _tag: "Connected", port: link.port } : link;

const connectionStatus = ConnectionStatus.toLayer(
  Effect.gen(function* () {
    const connection = yield* Connection;
    return () => Stream.map(connection.links, stateOf);
  }),
);

// The connection to the pico that source gives, and what reads it: the connection's status, Daemon and Query.
export const ConnectedPico = (source: ConnectionSource) =>
  connectionStatus.pipe(
    Layer.provideMerge(Layer.mergeAll(Query.layer(), DaemonLive)),
    Layer.provideMerge(Connection.layer(source)),
  );

// The front end of a shell, over the pico that source gives, the plugins that plugins gives and the device
// database it is provided with, where everything it keeps is under keyPrefix.
export const FrontEnd = <R>({
  source,
  keyPrefix,
  plugins,
  requests,
  tabs,
}: {
  readonly source: ConnectionSource;
  readonly keyPrefix: string;
  readonly plugins: Layer.Layer<PluginSource, never, R>;
  readonly requests: Queue.Enqueue<OpenRequest>;
  readonly tabs: PubSub.PubSub<ShownTabs>;
}) => {
  // Lines reads the same Drafts and Entries that the plugins do, so one layer value builds them once.
  const held = Layer.mergeAll(DraftsLive, EntriesLive(keyPrefix));
  return Plugins.layer(keyPrefix).pipe(
    Layer.provide(plugins),
    Layer.provide([
      held,
      LinesLive.pipe(Layer.provide(held)),
      LayoutLive(requests),
      OpenRequestsLive(requests),
      TabsLive(tabs),
    ]),
    Layer.provideMerge(ShellCommandsLive),
    Layer.provideMerge(ShellOpenersLive),
    Layer.provideMerge(NewTabListenersLive),
    Layer.provideMerge(DraftStore.layer(keyPrefix)),
    Layer.provideMerge(CopyStore.layer(keyPrefix)),
    Layer.provideMerge(ConnectedPico(source)),
  );
};
