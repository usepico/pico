import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FiberMap from "effect/FiberMap";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { accept } from "@usepico/device-channel";
import type { ActionFailed } from "@usepico/kernel-api";
import { type ConnectionId, serverDial, type ServerRoute } from "@usepico/relay-channel";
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
    // The connections that are not yet admitted, each with its websocket once that is open. The open ones
    // are in the order they opened in.
    const handshakes = new Map<Fiber.Fiber<unknown, unknown>, WebSocket | undefined>();

    // Takes a place among the handshakes until the scope closes. At the cap it is the place of the oldest
    // open one, taken once that websocket is gone. The relay ends a phone when pico's connection for it
    // closes, but cuts the control connection when it has seen none for 15 seconds, so a phone still
    // being dialed is not ended. maxDials is below the cap, so there is always an open one.
    const takePlace = Effect.withFiber((fiber) => {
      const oldest =
        handshakes.size < maxHandshakes
          ? undefined
          : [...handshakes].find(([, websocket]) => websocket !== undefined);
      if (oldest !== undefined) handshakes.delete(oldest[0]);
      handshakes.set(fiber, undefined);
      return Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => handshakes.delete(fiber)));
        if (oldest !== undefined) {
          const [ended, websocket] = oldest;
          yield* Fiber.interrupt(ended);
          // Its own close waits for the relay's answer.
          websocket?.terminate();
        }
        return {
          opened: (websocket: WebSocket) => {
            handshakes.delete(fiber);
            handshakes.set(fiber, websocket);
          },
          admitted: () => handshakes.delete(fiber),
        };
      });
    }).pipe(Effect.uninterruptible);

    const serve = (connectionId: ConnectionId) =>
      Effect.gen(function* () {
        // Closed after the place is given up, so that no more than maxDials places are being dialed.
        const dialing = yield* Scope.fork(yield* Effect.scope);
        yield* Scope.provide(dials.takeScoped(1), dialing);
        const place = yield* takePlace;
        const opened = yield* Deferred.make<WebSocket>();
        const accepted = yield* Effect.gen(function* () {
          const { url, headers } = serverDial(route, connectionId);
          const ws = yield* Effect.acquireRelease(
            Effect.sync(() => {
              const dialed = new WebSocket(url, { headers });
              dialed.addEventListener("open", () =>
                Deferred.doneUnsafe(opened, Effect.succeed(dialed)),
              );
              return dialed;
            }),
            (dialed) => Effect.sync(() => dialed.close(1000)),
          );
          return yield* accept({ websocket: ws, keyPair });
        }).pipe(Effect.forkScoped);
        const websocket = yield* Effect.raceFirst(
          Deferred.await(opened),
          Effect.andThen(Fiber.join(accepted), Deferred.await(opened)),
        );
        place.opened(websocket);
        yield* Scope.close(dialing, Exit.void);
        const { auth, admit, reject } = yield* Fiber.join(accepted);
        const verdict = yield* devices.authenticate(auth);
        if (verdict._tag === "Rejected") return yield* reject(verdict.reason);
        const phone = yield* admit(verdict);
        place.admitted();
        yield* Effect.raceFirst(
          Effect.flatMap(serverUrl, (url) => bridge(phone, url)),
          untilSilent(websocket),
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
