import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import { ControlMessage } from "@usepico/relay-channel";

export type Frame = string | Uint8Array;

export interface Dial {
  readonly url: string;
  readonly headers?: Record<string, string>;
}

const decodeControl = Schema.decodeUnknownEffect(ControlMessage);

// One end's websocket to the relay, without the channel's encryption.
export const dialRaw = ({ url, headers = {} }: Dial) =>
  Effect.gen(function* () {
    const frames = yield* Queue.unbounded<Frame>();
    const closed = yield* Deferred.make<number>();
    const socket = yield* Effect.acquireRelease(
      Effect.callback<WebSocket, "refused">((resume) => {
        const socket = new WebSocket(url, { headers });
        socket.binaryType = "arraybuffer";
        socket.onmessage = (event: MessageEvent<string | ArrayBuffer>) => {
          Queue.offerUnsafe(
            frames,
            typeof event.data === "string" ? event.data : new Uint8Array(event.data),
          );
        };
        socket.onclose = (event) => {
          Deferred.doneUnsafe(closed, Exit.succeed(event.code));
        };
        socket.onopen = () => resume(Effect.succeed(socket));
        socket.onerror = () => resume(Effect.fail("refused"));
      }),
      (socket) => Effect.sync(() => socket.close()),
    );
    return {
      next: Queue.take(frames),
      control: Effect.flatMap(Queue.take(frames), decodeControl),
      send: (frame: Frame) => Effect.sync(() => socket.send(frame)),
      // The relay answers once it has read every frame sent before.
      ping: Effect.callback<void>((resume) => {
        socket.addEventListener("pong", () => resume(Effect.void), { once: true });
        socket.ping();
      }),
      close: Effect.andThen(
        Effect.sync(() => socket.close(1000)),
        Deferred.await(closed),
      ),
      closed: Deferred.await(closed),
      isClosed: Deferred.isDone(closed),
    };
  });
