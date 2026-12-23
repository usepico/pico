import { assert } from "@effect/vitest";
import * as BunSocket from "@effect/platform-bun/BunSocket";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Socket from "effect/socket/Socket";

type Frame = string | Uint8Array;

const bytes = (data: unknown): Frame => {
  if (typeof data === "string") return data;
  assert(data instanceof ArrayBuffer);
  return new Uint8Array(data);
};

// Every message that crosses the websockets dialed through it, which is all the relay gets to see.
export const wireTap = () => {
  const sent: Array<Frame> = [];
  const received: Array<Frame> = [];
  const firstSent = Deferred.makeUnsafe<void>();
  const layer = Layer.effect(
    Socket.WebSocketConstructor,
    Effect.gen(function* () {
      const construct = yield* Socket.WebSocketConstructor;
      return Socket.WebSocketConstructor.of((url, options) => {
        const socket = construct(url, options);
        const send = socket.send.bind(socket);
        socket.addEventListener("message", ({ data }) => received.push(bytes(data)));
        return Object.assign(socket, {
          send: (data: string | Uint8Array<ArrayBuffer>) => {
            sent.push(typeof data === "string" ? data : data.slice());
            Deferred.doneUnsafe(firstSent, Effect.void);
            send(data);
          },
        });
      });
    }),
  ).pipe(Layer.provide(BunSocket.layerWebSocketConstructor));
  return { layer, sent, received, firstSent: Deferred.await(firstSent) };
};

export const holds = (frames: ReadonlyArray<Frame>, needle: string) =>
  frames.some((frame) => Buffer.from(frame).includes(needle));
