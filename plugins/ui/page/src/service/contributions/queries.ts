import * as Duration from "effect/Duration";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import * as Query from "effect/ui/Query";
import type { PluginCode } from "../plugin-source.ts";

// Each load of a plugin gets a query cache of its own: a cache keeps the first definition of each
// query name, so changed code in a shared one would get the old code's answers and schemas.
// Its persisted answers stay on the device without a limit, so a window that starts while pico/server
// is down shows what it showed last. The cache runs each query with the context it is built in, so
// only the persistence gets the store.
export const queriesOf = ({ plugin, id }: PluginCode, store: KeyValueStore.KeyValueStore) =>
  Query.layer().pipe(
    Layer.provide(
      QueryPersistence.layerKvs({
        prefix: plugin,
        maxAge: Duration.infinity,
        version: id,
      }).pipe(Layer.provide(Layer.succeed(KeyValueStore.KeyValueStore, store))),
    ),
  );
