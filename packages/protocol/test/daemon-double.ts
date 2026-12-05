import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as HttpServerRequest from "effect/http/HttpServerRequest";
import * as HttpServerResponse from "effect/http/HttpServerResponse";
import * as Layer from "effect/Layer";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import * as Stream from "effect/Stream";
import { PicoRpcs } from "@pico/protocol";

// A daemon that answers a request without its token, or any other request it cannot upgrade, with
// the refusal status, 401 unless given, and the location when given. With unanswered, it never
// answers a plain request, one that asks for no upgrade; probed completes when one arrives.
export const daemonDouble = (options: {
  readonly token: string;
  readonly version: number;
  readonly refusal?: number;
  readonly location?: string;
  readonly unanswered?: true;
}) =>
  Effect.gen(function* () {
    const server = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
      disablePreemptiveShutdown: true,
    });
    const served = yield* Layer.build(
      Layer.merge(
        PicoRpcs.toLayer({
          Initialize: () => Effect.succeed({ protocolVersion: options.version }),
          Call: ({ action }) => Effect.succeed({ _tag: "Success", output: { action } }),
          Subscribe: () => Stream.empty,
        }),
        RpcSerialization.layerNdjson,
      ),
    );
    const rpc = yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(PicoRpcs), served);
    const requested: Array<string> = [];
    const probed = yield* Deferred.make<void>();
    yield* server.serve(
      Effect.gen(function* () {
        const request = yield* HttpServerRequest.HttpServerRequest;
        requested.push(request.url);
        if (request.headers.upgrade === undefined) {
          yield* Deferred.succeed(probed, undefined);
          if (options.unanswered) return yield* Effect.never;
        }
        const url = new URL(request.url, "http://127.0.0.1");
        return url.pathname === "/rpc" && url.searchParams.get("token") === options.token
          ? yield* rpc
          : HttpServerResponse.empty({
              status: options.refusal ?? 401,
              headers: options.location === undefined ? undefined : { location: options.location },
            });
      }).pipe(Effect.interruptible),
    );
    const { address } = server;
    return {
      port: address._tag === "UnixPathAddress" ? 0 : address.port,
      requested,
      probed: Deferred.await(probed),
    };
  });

// A server that opens any websocket and closes it at once, with a reason that holds the token the
// request carried. It counts the requests it gets.
export const tokenEcho = Effect.gen(function* () {
  let requests = 0;
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request, server) => {
          requests += 1;
          return server.upgrade(request, {
            data: new URL(request.url).searchParams.get("token") ?? "",
          })
            ? undefined
            : new Response(null, { status: 400 });
        },
        websocket: {
          data: "" as string,
          open: (socket) => socket.close(1000, `token=${socket.data}`),
          message: () => {},
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  return { port: Number(server.url.port), requests: Effect.sync(() => requests) };
});

// A server that refuses any websocket with 400 and answers a plain request with 503 and a body it
// never finishes. released completes when the client drops that body.
export const unfinishedRefusal = Effect.gen(function* () {
  const released = yield* Deferred.make<void>();
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request) =>
          request.headers.get("upgrade") === null
            ? new Response(
                new ReadableStream({
                  start: (body) => body.enqueue(new TextEncoder().encode("first")),
                  cancel: () => {
                    Deferred.doneUnsafe(released, Effect.void);
                  },
                }),
                { status: 503 },
              )
            : new Response(null, { status: 400 }),
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  return { port: Number(server.url.port), released: Deferred.await(released) };
});

// A server that opens any websocket and then sends nothing. opened completes when it opens one,
// pinged when the client's first RPC ping arrives on it.
export const silentAfterUpgrade = Effect.gen(function* () {
  const opened = yield* Deferred.make<void>();
  const pinged = yield* Deferred.make<void>();
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.serve({
        hostname: "127.0.0.1",
        port: 0,
        fetch: (request, server) =>
          server.upgrade(request) ? undefined : new Response(null, { status: 400 }),
        websocket: {
          open: () => {
            Deferred.doneUnsafe(opened, Effect.void);
          },
          message: (_socket, message) => {
            if (String(message).includes('"Ping"')) Deferred.doneUnsafe(pinged, Effect.void);
          },
        },
      }),
    ),
    (server) => Effect.promise(() => server.stop(true)),
  );
  return {
    port: Number(server.url.port),
    opened: Deferred.await(opened),
    pinged: Deferred.await(pinged),
  };
});

const websocketGuid = "258EAFA5-E914-47DA-95CA-C5AB0DC85B11";

// A server that completes any websocket handshake by hand and answers the client's first frame with
// a frame of a reserved opcode, which the client's websocket reports as an error. It answers any
// other request with 401 and counts the connections it gets.
export const badFrameAfterUpgrade = Effect.gen(function* () {
  let connections = 0;
  const heads = new WeakMap<object, string>();
  const upgraded = new WeakSet<object>();
  const server = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: {
          open: () => {
            connections += 1;
          },
          data: (socket, data) => {
            if (upgraded.has(socket)) {
              socket.write(new Uint8Array([0x83, 0x00]));
              return;
            }
            const head = `${heads.get(socket) ?? ""}${new TextDecoder().decode(data)}`;
            heads.set(socket, head);
            if (!head.includes("\r\n\r\n")) return;
            const key = /sec-websocket-key: (.*)\r\n/i.exec(head)?.[1];
            if (key === undefined) {
              socket.end("HTTP/1.1 401 Unauthorized\r\ncontent-length: 0\r\n\r\n");
              return;
            }
            upgraded.add(socket);
            const accept = new Bun.CryptoHasher("sha1")
              .update(`${key}${websocketGuid}`)
              .digest("base64");
            socket.write(
              `HTTP/1.1 101 Switching Protocols\r\nupgrade: websocket\r\nconnection: Upgrade\r\nsec-websocket-accept: ${accept}\r\n\r\n`,
            );
          },
        },
      }),
    ),
    (server) => Effect.sync(() => server.stop(true)),
  );
  return { port: server.port, connections: Effect.sync(() => connections) };
});
