// A stand-in pico/server: it speaks the protocol on a port of this machine and answers Initialize
// with the given roots, each Call with the number of calls so far or the answer the test gives its
// action, and each Subscribe with items the test sends once it has subscribed, or a Call sends. Closing its scope stops it the way pico/server stops: streams end, sockets close.
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as RpcSerialization from "effect/rpc/RpcSerialization";
import * as RpcServer from "effect/rpc/RpcServer";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { protocolVersion, ServerRpcs } from "@usepico/server/protocol";
import type { Call } from "@usepico/ui-api";

export const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

interface Item {
  readonly action: string;
  readonly value: Schema.Json;
}

export interface Answers {
  readonly answers?: Readonly<Record<string, Schema.Json>>;
  // What a Call of the action sends, given how many calls the server has had.
  readonly sends?: Readonly<Record<string, (calls: number) => Item>>;
  // The port to listen on, else a free one.
  readonly port?: number;
}

export const fakeServer = (
  roots: ReadonlyArray<Call>,
  { answers = {}, sends = {}, port = 0 }: Answers = {},
) =>
  Effect.gen(function* () {
    const items = yield* PubSub.unbounded<Item>();
    const calls: Array<{ readonly action: string; readonly input: Schema.Json }> = [];
    const subscriptions: Array<{ readonly action: string; readonly input: Schema.Json }> = [];
    const http = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port,
      gracefulShutdownTimeout: "100 millis",
    });
    if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
    const handlers = ServerRpcs.toLayer({
      Initialize: () => Effect.succeed({ protocolVersion, roots }),
      Call: ({ action, input }) =>
        Effect.gen(function* () {
          calls.push({ action, input });
          const send = sends[action];
          if (send !== undefined) yield* PubSub.publish(items, send(calls.length));
          return { _tag: "Success" as const, output: answers[action] ?? calls.length };
        }),
      Subscribe: ({ action, input }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(items);
            subscriptions.push({ action, input });
            return Stream.concat(
              Stream.succeed({ _tag: "Ready" } as const),
              Stream.fromSubscription(subscription).pipe(
                Stream.filter((item) => item.action === action),
                Stream.map(({ value }) => ({ _tag: "Item", value }) as const),
              ),
            );
          }),
        ),
    });
    const served = yield* Layer.build(Layer.merge(handlers, RpcSerialization.layerNdjson));
    yield* http.serve(
      yield* Effect.provideContext(RpcServer.toHttpEffectWebsocket(ServerRpcs), served),
    );
    return {
      endpoint: { port: http.address.port, token },
      calls,
      subscriptions,
      send: (action: string, value: Schema.Json) => PubSub.publish(items, { action, value }),
    };
  });

// A process on the given port that answers every request with the given status: 401 as a
// pico/server with another token does, 404 as a web server that took the port does. It writes the
// response itself, since happy-dom's Response is not one Bun can send, and lets any origin read it,
// since happy-dom's fetch asks first as a browser does.
export const answeringServer = (port: number, status: string) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port,
        socket: {
          data: (socket, request) => {
            const line = new TextDecoder().decode(request).startsWith("OPTIONS ")
              ? "204 No Content"
              : status;
            socket.end(
              `HTTP/1.1 ${line}\r\naccess-control-allow-origin: *\r\naccess-control-allow-headers: *\r\ncontent-length: 0\r\nconnection: close\r\n\r\n`,
            );
          },
        },
      }),
    ),
    (listener) => Effect.sync(() => listener.stop(true)),
  );
