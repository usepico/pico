import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Semaphore from "effect/Semaphore";
import * as Socket from "effect/socket/Socket";
import type { ActionFailed } from "@usepico/kernel-api";
import { accept, type ConnectionId, serverDial, type ServerRoute } from "@usepico/relay-channel";
import { bridge } from "./bridge.ts";
import type { Devices } from "./devices.ts";
import type { Identity } from "./identity.ts";
import { untilSilent } from "./liveness.ts";

const maxHandshakes = 32;
// Half of maxHandshakes, so that a phone gets its handshake done before later dials end it.
const maxDials = 16;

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
    const dials = yield* Semaphore.make(maxDials);
    // The connections that are open and not yet admitted, oldest first.
    const handshakes = new Set<ConnectionId>();

    // The relay ends a phone when pico's connection for it closes, but cuts the control connection when
    // it has seen none for 15 seconds. So only a connection that has opened may be ended for a newer one.
    const startHandshake = (connectionId: ConnectionId) =>
      Effect.suspend(() => {
        handshakes.add(connectionId);
        const [oldest] = handshakes;
        if (oldest === undefined || handshakes.size <= maxHandshakes) return Effect.void;
        handshakes.delete(oldest);
        return FiberMap.remove(connections, oldest);
      });

    const serve = (connectionId: ConnectionId) =>
      Effect.gen(function* () {
        let silent: Effect.Effect<void> = Effect.never;
        const opened = yield* Deferred.make<void>();
        const accepting = accept({ ...route, keyPair, connectionId }).pipe(
          Effect.provideService(Socket.WebSocketConstructor, (url) => {
            const ws = new WebSocket(url, { headers: serverDial(route).headers });
            ws.addEventListener("open", () => Deferred.doneUnsafe(opened, Effect.void));
            silent = untilSilent(ws);
            return ws;
          }),
        );
        const accepted = yield* Semaphore.withPermit(
          dials,
          Effect.gen(function* () {
            const fiber = yield* Effect.forkScoped(accepting);
            yield* Effect.raceFirst(Deferred.await(opened), Fiber.join(fiber));
            return fiber;
          }),
        );
        yield* startHandshake(connectionId);
        const { auth, admit, reject } = yield* Fiber.join(accepted);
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
          yield* FiberMap.run(connections, connectionId, serve(connectionId));
        }),
      close: (connectionId) => FiberMap.remove(connections, connectionId),
    };
    return answered;
  });
