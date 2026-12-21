import * as Effect from "effect/Effect";
import * as FetchHttpClient from "effect/http/FetchHttpClient";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Random from "effect/Random";
import * as Query from "effect/ui/Query";
import type { Launch } from "../../launch.ts";
import { ConnectionStatus, Probe, probeKey, WriteProbe } from "../api.ts";
import { Daemon } from "./daemon.ts";

export { Daemon } from "./daemon.ts";

const connectionStatus = ConnectionStatus.toLayer(
  Effect.gen(function* () {
    const daemon = yield* Daemon;
    return () => daemon.state;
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

const answers = Layer.mergeAll(connectionStatus, probe, writeProbe).pipe(
  Layer.provideMerge(Query.layer()),
);

export const FrontEnd = ({
  launch,
  origin,
  store,
}: {
  readonly launch: Launch;
  readonly origin: string;
  readonly store: Layer.Layer<KeyValueStore.KeyValueStore, unknown>;
}) =>
  answers.pipe(
    Layer.provide(Daemon.layer(launch, origin)),
    Layer.provide(store),
    Layer.provide(FetchHttpClient.layer),
  );
