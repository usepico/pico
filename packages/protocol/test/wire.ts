import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as NetAddress from "effect/net/NetAddress";
import * as Queue from "effect/Queue";
import * as RpcClient from "effect/rpc/RpcClient";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Schema from "effect/Schema";
import * as Socket from "effect/socket/Socket";
import * as SocketServer from "effect/socket/SocketServer";
import { type handlers, PicoRpcs } from "@pico/protocol";

type Frame = Uint8Array | string;

const decoder = new TextDecoder();

const parseJson = Schema.decodeUnknownSync(Schema.fromJsonString(Schema.Unknown));

type Inbox = Queue.Queue<Frame, Socket.SocketError>;

const closed = ({ code, reason }: Socket.CloseEvent) =>
  new Socket.SocketError({ reason: new Socket.SocketCloseError({ code, closeReason: reason }) });

const socketEnd = (inbox: Inbox, outbox: Inbox, sent: Array<string>) => {
  const write = (chunk: Frame | Socket.CloseEvent) =>
    Socket.isCloseEvent(chunk)
      ? Effect.asVoid(
          Effect.all([Queue.fail(outbox, closed(chunk)), Queue.fail(inbox, closed(chunk))]),
        )
      : Effect.sync(() =>
          sent.push(typeof chunk === "string" ? chunk : decoder.decode(chunk)),
        ).pipe(Effect.andThen(Queue.offer(outbox, chunk)), Effect.asVoid);
  return Socket.make({
    reader: Effect.succeed({
      pull: Effect.map(Queue.take(inbox), (frame) => [frame] as const),
      upgrade: () =>
        Effect.fail(new Socket.SocketError({ reason: new Socket.SocketUpgradeError({}) })),
    }),
    writer: Effect.succeed({
      write,
      writeAll: (chunks) => Effect.forEach(chunks, write, { discard: true }),
    }),
  });
};

// RpcTest skips serialization; this pair goes through the socket parser RpcServer's websocket uses.
export const wire = (served: ReturnType<typeof handlers>) =>
  Effect.gen(function* () {
    const toDaemon = yield* Queue.unbounded<Frame, Socket.SocketError>();
    const toClient = yield* Queue.unbounded<Frame, Socket.SocketError>();
    const lines = { fromClient: Array<string>(), fromDaemon: Array<string>() };
    const daemonEnd = socketEnd(toDaemon, toClient, lines.fromDaemon);
    const sockets = SocketServer.SocketServer.of({
      address: NetAddress.inetAddressFromStringUnsafe("127.0.0.1:0"),
      run: (handler) => handler(daemonEnd).pipe(Effect.orDie, Effect.andThen(Effect.never)),
    });
    yield* Layer.build(
      RpcServer.layer(PicoRpcs).pipe(
        Layer.provide(served),
        Layer.provide(RpcServer.layerProtocolSocketServer),
        Layer.provide(Layer.succeed(SocketServer.SocketServer, sockets)),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
    );
    return { socket: socketEnd(toClient, toDaemon, lines.fromClient), lines };
  });

export const connect = (socket: Socket.Socket) =>
  Effect.flatMap(
    Layer.build(
      RpcClient.layerProtocolSocket().pipe(
        Layer.provide(Layer.succeed(Socket.Socket, socket)),
        Layer.provide(RpcSerialization.layerNdjson),
      ),
    ),
    (protocol) => Effect.provide(RpcClient.make(PicoRpcs), protocol),
  );

export const messages = (lines: ReadonlyArray<string>): ReadonlyArray<unknown> =>
  lines.flatMap((line) =>
    line
      .split("\n")
      .filter((part) => part !== "")
      .map((part) => parseJson(part)),
  );
