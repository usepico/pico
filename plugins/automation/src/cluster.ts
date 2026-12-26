import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as ClusterWorkflowEngine from "effect/cluster/ClusterWorkflowEngine";
import * as MessageStorage from "effect/cluster/MessageStorage";
import * as RunnerHealth from "effect/cluster/RunnerHealth";
import * as Runners from "effect/cluster/Runners";
import * as RunnerStorage from "effect/cluster/RunnerStorage";
import * as Sharding from "effect/cluster/Sharding";
import * as ShardingConfig from "effect/cluster/ShardingConfig";
import * as SqlMessageStorage from "effect/cluster/SqlMessageStorage";
import * as Digest from "effect/crypto/Digest";
import * as SqlClient from "effect/sql/SqlClient";
import type { Retried } from "./retried.ts";

// Effect's SingleRunner, except that saving a reply is retried: Effect gives up after a second, and the
// execution then stands still until pico restarts.
export const cluster = (sql: SqlClient.SqlClient, retried: Retried) =>
  ClusterWorkflowEngine.layer.pipe(
    Layer.provideMerge(
      Layer.updateService(Sharding.layer, MessageStorage.MessageStorage, (storage) => ({
        ...storage,
        saveReply: (reply) => retried(Effect.orDie(storage.saveReply(reply))),
      })),
    ),
    Layer.provideMerge(Runners.layerNoop),
    Layer.provideMerge(SqlMessageStorage.layer),
    Layer.provide([
      RunnerStorage.layerMemory,
      RunnerHealth.layerNoop,
      ShardingConfig.layer({
        // A DurableClock wakes late by up to this; Effect's default is 10 s.
        entityMessagePollInterval: Duration.millis(500),
        // A stop waits this long for running steps; pico-launcher kills the daemon after 10 s.
        entityTerminationTimeout: Duration.seconds(1),
      }),
    ]),
    Layer.provide([Digest.layerWebCrypto, Layer.succeed(SqlClient.SqlClient, sql)]),
    Layer.orDie,
  );
