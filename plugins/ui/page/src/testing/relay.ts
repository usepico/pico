// A pico with pico/relay on behind a local relay, for tests that pair a device with it.
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import { OfferLink, RelayApi } from "@usepico/relay/api";
import { serve } from "@usepico/relay-service/local";
import { loopback } from "../service/loopback.ts";
import { type Beside, makeDirectory, picoHome, startServer } from "./index.ts";

// Not a string TypeScript follows: pico/relay needs Bun's WebSocket type, which this package's DOM types hide.
const relayEntry: string = "@usepico/relay";
const relayPlugin = Effect.promise(
  () => import(relayEntry) as Promise<{ readonly default: Beside["definition"] }>,
);

// A relay, which stop ends as it would end with its process. dialed names each connection a device sent
// something on.
export const localRelay = Effect.gen(function* () {
  const scope = yield* Scope.fork(yield* Effect.scope);
  const dialed = new Set<string>();
  const { url } = yield* serve({
    observe: ({ role, connectionId }) => {
      if (role === "client") dialed.add(connectionId);
    },
  }).pipe(Scope.provide(scope));
  return { url, dialed, stop: Scope.close(scope, Exit.void) };
});

export const picoBehind = (url: string) =>
  Effect.gen(function* () {
    const { home, serverDir } = yield* picoHome;
    yield* makeDirectory(`${home}/data/@usepico/relay`);
    const start = startServer(home, serverDir, [
      { name: "@usepico/relay", definition: (yield* relayPlugin).default, settings: { url } },
    ]);
    let server = yield* start;
    const call = (action: string, input: Schema.Json) =>
      Effect.gen(function* () {
        const { client } = yield* loopback(server).open;
        const outcome = yield* client.call(action, input);
        if (outcome._tag === "Failure") return yield* Effect.die(outcome.message);
        return outcome.output;
      }).pipe(Effect.scoped, Effect.orDie);
    const { offer, devices, revoke } = RelayApi.actions;
    return {
      offer: call(offer.name, {}).pipe(
        Effect.flatMap(Schema.decodeUnknownEffect(offer.output)),
        Effect.flatMap(({ link }) => Schema.decodeEffect(OfferLink)(link)),
        Effect.orDie,
      ),
      devices: Effect.orDie(
        Effect.flatMap(call(devices.name, {}), Schema.decodeUnknownEffect(devices.output)),
      ),
      revoke: (id: string) => call(revoke.name, { id }),
      stop: Effect.suspend(() => server.stop),
      start: Effect.map(start, (next) => {
        server = next;
      }),
    };
  });
