import * as Effect from "effect/Effect";
import * as Socket from "effect/socket/Socket";

const pass = (from: Socket.Socket, to: Socket.Socket) =>
  Effect.gen(function* () {
    const { pull } = yield* from.reader;
    const { writeAll } = yield* to.writer;
    return yield* Effect.forever(Effect.flatMap(pull, writeAll));
  });

// Passes frames between a device and pico/server at url until either ends or a frame cannot be passed
// on: a call whose answer was dropped would wait forever. Bun's WebSocket uses no proxy from the
// environment, unlike its fetch, so the ticket in url stays on this machine. The channel to the device
// compresses frames itself, so pico/server is offered no compression.
export const bridge = (device: Socket.Socket, url: string) =>
  Effect.gen(function* () {
    const server = yield* Socket.fromWebSocket(
      Effect.acquireRelease(
        Effect.sync(() => new WebSocket(url, { perMessageDeflate: false })),
        (ws) => Effect.sync(() => ws.terminate()),
      ),
      { disableReconnects: true },
    );
    return yield* Effect.raceFirst(pass(device, server), pass(server, device));
  }).pipe(Effect.scoped);
