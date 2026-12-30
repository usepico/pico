import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FiberMap from "effect/FiberMap";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import type { ActionFailed } from "@usepico/kernel-api";
import { type ConnectionId, serverDial, type ServerRoute } from "@usepico/relay-channel";
import { untilSilent } from "./liveness.ts";
import { attach, pipe } from "./pipe.ts";

// Half the 32 handshakes that pico/devices holds, so that a device gets its handshake done before later
// dials end it.
const maxDials = 16;
// What a dial may take until the ticket's websocket is open, which is where pico/devices starts to count
// the handshake and its deadline.
const dialLimit = "10 seconds";

interface Options<R> {
  readonly route: ServerRoute;
  readonly ticketUrl: Effect.Effect<string, ActionFailed, R>;
}

export interface Connections<R> {
  readonly open: (id: ConnectionId) => Effect.Effect<void, never, R>;
  readonly close: (id: ConnectionId) => Effect.Effect<void>;
}

const closedBy = (websocket: WebSocket) => Effect.sync(() => websocket.close(1000));

// The devices' connections, which outlive the control connection that names them.
export const makeConnections = <R>({ route, ticketUrl }: Options<R>) =>
  Effect.gen(function* () {
    const connections = yield* FiberMap.make<ConnectionId>();
    const dials = yield* Semaphore.make(maxDials);

    const serve = (connectionId: ConnectionId) =>
      Effect.gen(function* () {
        // Closed once the ticket's websocket is open, so that no more than maxDials are being dialed.
        const dialing = yield* Scope.fork(yield* Effect.scope);
        yield* Scope.provide(dials.takeScoped(1), dialing);
        const ends = yield* Effect.gen(function* () {
          const { url, headers } = serverDial(route, connectionId);
          const relay = yield* Effect.acquireRelease(
            Effect.sync(() => new WebSocket(url, { headers })),
            closedBy,
          );
          const relayEnd = yield* attach(relay);
          const ticket = yield* Effect.acquireRelease(
            Effect.map(
              ticketUrl,
              (ticketed) => new WebSocket(ticketed, { perMessageDeflate: false }),
            ),
            closedBy,
          );
          return { relayEnd, ticketEnd: yield* attach(ticket) };
        }).pipe(Effect.timeout(dialLimit));
        yield* Scope.close(dialing, Exit.void);
        yield* Effect.raceFirst(
          pipe(ends.relayEnd, ends.ticketEnd),
          untilSilent(ends.relayEnd.websocket),
        );
      }).pipe(
        Effect.scoped,
        Effect.catchTag("ActionFailed", (error) =>
          Effect.logWarning(`pico/relay ended a device's connection: ${error.message}`),
        ),
        Effect.catchDefect((defect) =>
          Effect.logError("pico/relay ended a device's connection on an unexpected error", defect),
        ),
        // A device that leaves or never finishes its handshake is no fault, and anyone who knows the
        // server id can cause one, so it is not logged.
        Effect.ignore,
      );

    const answered: Connections<R> = {
      open: (connectionId) =>
        Effect.gen(function* () {
          if (yield* FiberMap.has(connections, connectionId)) return;
          yield* FiberMap.run(connections, connectionId, serve(connectionId));
        }),
      close: (connectionId) => FiberMap.remove(connections, connectionId),
    };
    return answered;
  });
