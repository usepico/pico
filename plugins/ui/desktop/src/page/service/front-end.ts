import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Random from "effect/Random";
import * as Stream from "effect/Stream";
import * as Query from "effect/ui/Query";
import type { Launch } from "../../launch.ts";
import { type ConnectionState, ConnectionStatus, Probe, probeKey, WriteProbe } from "../api.ts";
import { Connection, type Link } from "./connection.ts";
import { DaemonLive } from "./daemon.ts";
import { type ImportBundle, Plugins } from "./plugins.ts";

export { Connection } from "./connection.ts";
export { DaemonLive } from "./daemon.ts";
export { type Plugin, Plugins } from "./plugins.ts";

const stateOf = (link: Link): ConnectionState =>
  link._tag === "Connected" ? { _tag: "Connected", port: link.port } : link;

const connectionStatus = ConnectionStatus.toLayer(
  Effect.gen(function* () {
    const connection = yield* Connection;
    return () => Stream.map(connection.links, stateOf);
  }),
);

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
  importBundle,
}: {
  readonly launch: Launch;
  readonly origin: string;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
  readonly importBundle: ImportBundle;
}) =>
  Layer.mergeAll(connectionStatus, probe, writeProbe, Plugins.layer(importBundle, launch)).pipe(
    Layer.provideMerge(Layer.mergeAll(Query.layer(), DaemonLive)),
    Layer.provideMerge(Connection.layer(launch, origin)),
    Layer.provide(store),
    Layer.provide(FetchHttpClient.layer),
  );
