import * as Effect from "effect/Effect";
import * as Socket from "effect/socket/Socket";

// A websocket that is open and is being read, answered once it is open. What arrives from the moment the
// websocket was made is kept until it is pulled.
export const attach = (websocket: WebSocket) =>
  Effect.gen(function* () {
    const socket = yield* Socket.fromWebSocket(Effect.succeed(websocket), {
      disableReconnects: true,
    });
    const { pull } = yield* socket.reader;
    const { writeAll } = yield* socket.writer;
    return { websocket, pull, writeAll };
  });

type End = Effect.Success<ReturnType<typeof attach>>;

const pass = (from: End, to: End) => Effect.forever(Effect.flatMap(from.pull, to.writeAll));

const endedNormally = ({ reason }: Socket.SocketError) =>
  reason._tag === "SocketCloseError" && reason.code === 1000;

// Passes frames between a connection of the relay and the websocket of a pico/devices ticket until either
// ends, unread and in order. The relay's websocket is ended as pico/devices ended the ticket's: with a
// normal close when that was meant, and at once otherwise, because a normal close waits for the relay's
// answer.
export const pipe = (relay: End, ticket: End) =>
  Effect.raceFirst(
    pass(relay, ticket),
    pass(ticket, relay).pipe(
      Effect.tapError((error) =>
        Effect.sync(() => {
          if (!endedNormally(error)) relay.websocket.terminate();
        }),
      ),
    ),
  );
