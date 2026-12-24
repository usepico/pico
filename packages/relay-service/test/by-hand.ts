import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import type { Dial } from "./raw-socket.ts";

export const upgradeRequest = ({ url, headers = {} }: Dial) => {
  const { host, pathname, search } = new URL(url);
  return [
    `GET ${pathname}${search} HTTP/1.1`,
    `Host: ${host}`,
    "Upgrade: websocket",
    "Connection: Upgrade",
    "Sec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==",
    "Sec-WebSocket-Version: 13",
    ...Object.entries(headers).map(([name, value]) => `${name}: ${value}`),
    "\r\n",
  ].join("\r\n");
};

const opcodes = { binary: 0x2, close: 0x8, reserved: 0xb };

const encode = (opcode: keyof typeof opcodes, payload: Uint8Array) => {
  const head = Buffer.alloc(8);
  head[0] = 0x80 | opcodes[opcode];
  head[1] = 0x80 | 126;
  head.writeUInt16BE(payload.length, 2);
  return Buffer.concat([head, payload]);
};

// A websocket over plain TCP. It reads the relay's close frame and never answers it by itself, which
// no WebSocket class allows.
export const dialByHand = Effect.fnUntraced(function* (dial: Dial) {
  const { hostname, port } = new URL(dial.url);
  const upgraded = yield* Deferred.make<void>();
  const closed = yield* Deferred.make<number>();
  const messages = yield* Queue.unbounded<string>();
  const hungUp = yield* Deferred.make<void>();
  let unread = Buffer.alloc(0);
  let open = false;
  const readFrames = () => {
    while (unread.length >= 2) {
      const short = unread.readUInt8(1) & 0x7f;
      const start = short === 127 ? 10 : short === 126 ? 4 : 2;
      if (unread.length < start) return;
      const length =
        short === 127
          ? Number(unread.readBigUInt64BE(2))
          : short === 126
            ? unread.readUInt16BE(2)
            : short;
      if (unread.length < start + length) return;
      if ((unread.readUInt8(0) & 0x0f) === opcodes.close)
        Deferred.doneUnsafe(closed, Effect.succeed(unread.readUInt16BE(start)));
      else Queue.offerUnsafe(messages, unread.toString("utf8", start, start + length));
      unread = unread.subarray(start + length);
    }
  };
  const socket = yield* Effect.acquireRelease(
    Effect.promise(() =>
      Bun.connect({
        hostname,
        port: Number(port),
        socket: {
          open: (socket) => {
            socket.write(upgradeRequest(dial));
          },
          data: (_socket, chunk) => {
            unread = Buffer.concat([unread, chunk]);
            if (!open) {
              const end = unread.indexOf("\r\n\r\n");
              if (end === -1) return;
              open = true;
              unread = unread.subarray(end + 4);
              Deferred.doneUnsafe(upgraded, Effect.void);
            }
            readFrames();
          },
          close: () => {
            Deferred.doneUnsafe(hungUp, Effect.void);
          },
        },
      }),
    ),
    (socket) => Effect.sync(() => socket.terminate()),
  );
  yield* Deferred.await(upgraded);
  return {
    send: (opcode: keyof typeof opcodes, payload: Uint8Array = new Uint8Array(0)) =>
      Effect.sync(() => {
        socket.write(encode(opcode, payload));
      }),
    next: Queue.take(messages),
    closed: Deferred.await(closed),
    hungUp: Deferred.await(hungUp),
  };
});
