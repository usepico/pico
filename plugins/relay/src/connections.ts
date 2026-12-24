import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Socket from "effect/socket/Socket";
import type { ActionFailed } from "@usepico/kernel-api";
import { accept, type ConnectionId, serverDial, type ServerRoute } from "@usepico/relay-channel";
import { bridge } from "./bridge.ts";
import type { Devices } from "./devices.ts";
import type { Identity } from "./identity.ts";
import { untilSilent } from "./liveness.ts";

const maxHandshakes = 32;

interface Options<R> {
  readonly route: ServerRoute;
  readonly keyPair: Pick<Identity, "publicKey" | "secretKey">;
  readonly devices: Devices;
  readonly serverUrl: Effect.Effect<string, ActionFailed, R>;
}

export interface Connections<R> {
  readonly open: (id: ConnectionId) => Effect.Effect<void, never, R>;
  readonly close: (id: ConnectionId) => Effect.Effect<void>;
}

// The phones' connections, which outlive the control connection that names them.
export const makeConnections = <R>({ route, keyPair, devices, serverUrl }: Options<R>) =>
  Effect.gen(function* () {
    const connections = yield* FiberMap.make<ConnectionId>();
    // The connections not yet admitted, oldest first.
    const handshakes = new Set<ConnectionId>();

    const serve = (connectionId: ConnectionId) =>
      Effect.gen(function* () {
        let silent: Effect.Effect<void> = Effect.never;
        const { auth, admit, reject } = yield* accept({ ...route, keyPair, connectionId }).pipe(
          Effect.provideService(Socket.WebSocketConstructor, (url) => {
            const ws = new WebSocket(url, { headers: serverDial(route).headers });
            silent = untilSilent(ws);
            return ws;
          }),
        );
        const verdict = yield* devices.authenticate(auth);
        if (verdict._tag === "Rejected") return yield* reject(verdict.reason);
        const phone = yield* admit(verdict);
        handshakes.delete(connectionId);
        yield* Effect.raceFirst(
          Effect.flatMap(serverUrl, (url) => bridge(phone, url)),
          silent,
        );
      }).pipe(
        Effect.scoped,
        Effect.catchTag("ActionFailed", (error) =>
          Effect.logWarning(`pico/relay ended a phone's connection: ${error.message}`),
        ),
        Effect.catchDefect((defect) =>
          Effect.logError("pico/relay ended a phone's connection on an unexpected error", defect),
        ),
        // A phone that leaves or never finishes its handshake is no fault, and anyone who knows the
        // server id can cause one, so it is not logged.
        Effect.ignore,
        Effect.ensuring(Effect.sync(() => handshakes.delete(connectionId))),
      );

    const answered: Connections<R> = {
      open: (connectionId) =>
        Effect.gen(function* () {
          if (yield* FiberMap.has(connections, connectionId)) return;
          const [oldest] = handshakes;
          // The relay cuts the control connection when a phone waits 15 seconds for its dial, so a new
          // phone is dialed at once and the oldest unfinished handshake makes room for it.
          if (oldest !== undefined && handshakes.size >= maxHandshakes)
            yield* FiberMap.remove(connections, oldest);
          handshakes.add(connectionId);
          yield* FiberMap.run(connections, connectionId, serve(connectionId));
        }),
      close: (connectionId) => FiberMap.remove(connections, connectionId),
    };
    return answered;
  });
