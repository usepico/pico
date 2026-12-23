import * as Arr from "effect/Array";
import * as Effect from "effect/Effect";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { RelayUnreachable } from "./connect-error.ts";

export type Frame = Uint8Array | string;
export type Frames = Arr.NonEmptyReadonlyArray<Frame>;

export interface Link {
  readonly pull: Effect.Effect<Frames, Socket.SocketError>;
  readonly take: Effect.Effect<Frame, Socket.SocketError>;
  readonly send: (record: Uint8Array<ArrayBuffer>) => void;
  readonly close: (code?: number, reason?: string) => void;
}

const open = 1;

export const describe = (error: unknown): string => {
  if (!Socket.isSocketError(error)) return error instanceof Error ? error.message : String(error);
  const { reason } = error;
  if (reason._tag === "SocketCloseError")
    return `the connection closed with code ${reason.message}`;
  const cause = "cause" in reason ? reason.cause : undefined;
  return cause instanceof Error || cause instanceof ErrorEvent ? cause.message : reason.message;
};

const unreachable = (error: unknown) => new RelayUnreachable({ detail: describe(error) });

export const dial = Effect.fnUntraced(function* (
  url: string,
  options?: Socket.WebSocketClientOptions,
): Effect.fn.Return<Link, RelayUnreachable, Scope.Scope | Socket.WebSocketConstructor> {
  const construct = yield* Socket.WebSocketConstructor;
  const ws = yield* Effect.acquireRelease(
    Effect.try({ try: () => construct(url, options), catch: unreachable }),
    (ws) => Effect.sync(() => ws.close(1000)),
  );
  const socket = yield* Socket.fromWebSocket(Effect.succeed(ws), { openTimeout: "10 seconds" });
  const reader = yield* socket.reader.pipe(Effect.mapError(unreachable));
  let queued: ReadonlyArray<Frame> = [];
  const pull = Effect.suspend(() => {
    if (!Arr.isReadonlyArrayNonEmpty(queued)) return reader.pull;
    const frames = queued;
    queued = [];
    return Effect.succeed(frames);
  });
  return {
    pull,
    take: Effect.map(pull, ([first, ...rest]) => {
      queued = rest;
      return first;
    }),
    send: (record) => {
      if (ws.readyState !== open) throw new Error("the connection is closed");
      ws.send(record);
    },
    close: (code = 1000, reason) => ws.close(code, reason),
  };
});
