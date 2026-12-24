import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import { type ConnectionState, ConnectionStatus } from "../api.ts";
import { Connection, type ConnectionSource, type Link } from "./connection.ts";
import { DaemonLive } from "./daemon.ts";
import { LayoutLive, type OpenRequest } from "./layout.ts";
import { type ImportBundle, Plugins } from "./plugins.ts";

export { chooseFeatures } from "./chosen.ts";
export { Connection, type ConnectionSource } from "./connection.ts";
export { DaemonLive } from "./daemon.ts";
export { LayoutLive, type OpenRequest } from "./layout.ts";
export { loopback } from "./loopback.ts";
export { type ImportBundle, type Plugin, Plugins } from "./plugins.ts";

const stateOf = (link: Link): ConnectionState =>
  link._tag === "Connected" ? { _tag: "Connected", port: link.port } : link;

const connectionStatus = ConnectionStatus.toLayer(
  Effect.gen(function* () {
    const connection = yield* Connection;
    return () => Stream.map(connection.links, stateOf);
  }),
);

// The front end of a shell, over the pico that source gives and the device store it is provided
// with, where everything it keeps is under keyPrefix.
export const FrontEnd = ({
  source,
  keyPrefix,
  importBundle,
  requests,
}: {
  readonly source: ConnectionSource;
  readonly keyPrefix: string;
  readonly importBundle: ImportBundle;
  readonly requests: Queue.Enqueue<OpenRequest>;
}) =>
  Layer.merge(
    connectionStatus,
    Plugins.layer(importBundle, keyPrefix).pipe(Layer.provide(LayoutLive(requests))),
  ).pipe(
    Layer.provideMerge(Layer.mergeAll(Query.layer(), DaemonLive)),
    Layer.provideMerge(Connection.layer(source)),
  );
