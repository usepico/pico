import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";
import { connectWith } from "../connect.ts";

// The client library over a websocket the test has opened.
export const clientOver = (socket: Socket.Socket) =>
  connectWith(
    {
      socket: () => Layer.succeed(Socket.Socket, socket),
      unopened: () => Effect.succeed({ _tag: "Other", port: 1, detail: "the socket is not open" }),
    },
    { port: 1, token: "a".repeat(43) },
  );
