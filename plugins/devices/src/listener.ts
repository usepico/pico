// @effect-diagnostics globalDate:off
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Fiber from "effect/Fiber";
import * as FiberSet from "effect/FiberSet";
import { accept, maxRecordBytes, type NoiseKeyPair } from "@usepico/device-channel";
import type { ActionFailed } from "@usepico/kernel-api";
import { bridge } from "./bridge.ts";
import type { Devices } from "./devices.ts";
import { HostSocket } from "./host-socket.ts";

const maxHandshakes = 32;
const spendWithin = Duration.seconds(10);
const channelPath = "/channel";
// One answer of up to 64 MiB is written in one go, and the transport that reads it runs in this process
// and reads nothing until the turn ends.
const backpressureLimit = 4 * maxRecordBytes;

const sha256Hex = (text: string) => new Bun.CryptoHasher("sha256").update(text).digest("hex");

interface Slot {
  socket?: HostSocket;
}

interface Options<R> {
  readonly keyPair: NoiseKeyPair;
  readonly devices: Devices;
  readonly serverUrl: Effect.Effect<string, ActionFailed, R>;
}

// Listens on loopback for the connections that transports carry devices over, each behind a one-use
// ticket, and answers the URL of a new one.
export const listen = <R>({ keyPair, devices, serverUrl }: Options<R>) =>
  Effect.gen(function* () {
    const connections = yield* FiberSet.make();
    const run = yield* FiberSet.runtime(connections)<R>();

    // Each unspent ticket by its hash, which says nothing of the ticket through how long a lookup takes.
    // A ticket lives 10 real seconds, whatever clock a test moves.
    const unspent = new Map<string, number>();
    const issue = Effect.sync(() => {
      const ticket = Base64Url.encode(crypto.getRandomValues(new Uint8Array(32)));
      const now = Date.now();
      for (const [each, expiresAt] of unspent) if (expiresAt <= now) unspent.delete(each);
      unspent.set(sha256Hex(ticket), now + Duration.toMillis(spendWithin));
      return ticket;
    });
    const spend = (given: string | null) => {
      if (given === null) return false;
      const hash = sha256Hex(given);
      const expiresAt = unspent.get(hash);
      unspent.delete(hash);
      return expiresAt !== undefined && Date.now() < expiresAt;
    };

    // The connections that have not finished their handshake, the oldest first.
    const handshakes = new Map<Fiber.Fiber<unknown, unknown>, HostSocket>();

    // Ends the oldest handshake when there are 32. Its websocket ends with no close frame, so that the
    // transport can tell it from an end that was meant, and drops what it carries. Nothing waits for its
    // fiber, so that the new connection's fiber starts reading in this turn.
    const makeRoom = () => {
      const oldest =
        handshakes.size < maxHandshakes ? undefined : handshakes.entries().next().value;
      if (oldest === undefined) return;
      const [ended, websocket] = oldest;
      handshakes.delete(ended);
      websocket.terminate();
      run(Fiber.interrupt(ended));
    };

    // Takes a place among the handshakes until the scope closes.
    const takePlace = (socket: HostSocket) =>
      Effect.withFiber((fiber) => {
        handshakes.set(fiber, socket);
        return Effect.as(
          Effect.addFinalizer(() => Effect.sync(() => handshakes.delete(fiber))),
          { admitted: () => handshakes.delete(fiber) },
        );
      });

    const serve = (socket: HostSocket) =>
      Effect.gen(function* () {
        yield* Effect.addFinalizer(() => Effect.sync(() => socket.close(1000)));
        const place = yield* takePlace(socket);
        const { auth, admit, reject } = yield* accept({ websocket: socket, keyPair });
        const verdict = yield* devices.authenticate(auth);
        if (verdict._tag === "Rejected") return yield* reject(verdict.reason);
        const device = yield* admit(verdict);
        place.admitted();
        return yield* Effect.flatMap(serverUrl, (url) => bridge(device, url));
      }).pipe(
        Effect.scoped,
        Effect.catchTag("ActionFailed", (error) =>
          Effect.logWarning(`pico/devices ended a device's connection: ${error.message}`),
        ),
        Effect.catchDefect((defect) =>
          Effect.logError(
            "pico/devices ended a device's connection on an unexpected error",
            defect,
          ),
        ),
        // A device that leaves or never finishes its handshake is no fault, and anyone with a transport
        // can cause one, so it is not logged.
        Effect.ignore,
      );

    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve<Slot>({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request, upgrading) => {
            const url = new URL(request.url);
            const known =
              url.pathname === channelPath &&
              request.headers.get("upgrade")?.toLowerCase() === "websocket" &&
              spend(url.searchParams.get("ticket"));
            if (!known) return new Response(null, { status: 401 });
            return upgrading.upgrade(request, { data: {} })
              ? undefined
              : new Response(null, { status: 426 });
          },
          websocket: {
            maxPayloadLength: maxRecordBytes,
            backpressureLimit,
            perMessageDeflate: false,
            open: (peer) => {
              const socket = new HostSocket(peer);
              peer.data.socket = socket;
              makeRoom();
              run(serve(socket));
            },
            message: (peer, data) =>
              peer.data.socket?.receive(typeof data === "string" ? data : new Uint8Array(data)),
            close: (peer, code, reason) => peer.data.socket?.end(code, reason),
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    );

    return yield* Effect.succeed(
      Effect.map(issue, (ticket) => `ws://127.0.0.1:${server.port}${channelPath}?ticket=${ticket}`),
    );
  });
