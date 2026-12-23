import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Result from "effect/Result";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import type { Frame, Frames, Link } from "./link.ts";
import { NoiseProtocolError, type TransportKeys } from "./noise/index.ts";
import { decodeProtectedRecord, encodeProtectedRecord } from "./protected-records.ts";

export interface SealedSocket {
  readonly write: (chunk: Frame | Socket.CloseEvent) => Effect.Effect<void, Socket.SocketError>;
  readonly takeText: (maxBytes: number) => Effect.Effect<string, Socket.SocketError>;
  readonly socket: Socket.Socket;
}

const encoder = new TextEncoder();
const decoder = new TextDecoder("utf-8", { fatal: true, ignoreBOM: true });

const readError = (cause: unknown) =>
  new Socket.SocketError({ reason: new Socket.SocketReadError({ cause }) });

export const sealedSocket = (
  link: Link,
  keys: TransportKeys,
  scope: Scope.Closeable,
): SealedSocket => {
  let ended: Socket.SocketError | undefined;

  const open = (record: Frame, maxBytes?: number): Result.Result<Frame, Socket.SocketError> => {
    if (ended !== undefined) return Result.fail(ended);
    try {
      if (typeof record === "string") throw new NoiseProtocolError("expected a binary record");
      const { kind, data } = decodeProtectedRecord(record, keys.receive, maxBytes);
      return Result.succeed(kind === "text" ? decoder.decode(data) : data);
    } catch (cause) {
      ended = readError(cause);
      link.close();
      return Result.fail(ended);
    }
  };

  const openAll = ([head, ...rest]: Frames): Result.Result<Frames, Socket.SocketError> =>
    Result.map(open(head), (first) => {
      const frames: [Frame, ...Array<Frame>] = [first];
      for (const record of rest) {
        const frame = open(record);
        if (Result.isFailure(frame)) break;
        frames.push(frame.success);
      }
      return frames;
    });

  const live = <A, R>(read: Effect.Effect<A, Socket.SocketError, R>) =>
    Effect.suspend(() => (ended === undefined ? read : Effect.fail(ended)));

  const pull = live(Effect.flatMap(link.pull, (records) => Effect.fromResult(openAll(records))));

  const write = (chunk: Frame | Socket.CloseEvent) =>
    Effect.try({
      try: () => {
        if (Socket.isCloseEvent(chunk)) link.close(chunk.code, chunk.reason);
        else if (typeof chunk === "string")
          link.send(encodeProtectedRecord("text", encoder.encode(chunk), keys.send));
        else link.send(encodeProtectedRecord("binary", chunk, keys.send));
      },
      catch: (cause) =>
        ended ?? new Socket.SocketError({ reason: new Socket.SocketWriteError({ cause }) }),
    });

  const release = Effect.suspend(() => {
    ended ??= new Socket.SocketError({ reason: new Socket.SocketCloseError({ code: 1000 }) });
    return Scope.close(scope, Exit.void);
  });

  return {
    write,
    takeText: (maxBytes) =>
      Effect.flatMap(link.take, (record) =>
        Effect.fromResult(
          Result.flatMap(open(record, maxBytes), (frame) =>
            typeof frame === "string"
              ? Result.succeed(frame)
              : Result.fail(readError(new NoiseProtocolError("expected a text frame"))),
          ),
        ),
      ),
    socket: Socket.make({
      reader: live(
        Effect.as(
          Effect.addFinalizer(() => release),
          { pull, upgrade: Socket.SocketUpgradeError.unsupported },
        ),
      ),
      writer: Effect.succeed({
        write,
        writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
      }),
    }),
  };
};
