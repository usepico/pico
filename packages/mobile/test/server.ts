// A stand-in pico/server: it speaks the protocol on a port of this machine and answers Initialize
// with the given roots, each Call with the number of calls so far or the answer the test gives its
// action, and each Subscribe with items the test sends once it has subscribed, or a Call sends. Closing its scope stops it the way pico/server stops: streams end, sockets close.
import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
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
}

export const fakeServer = (
  roots: ReadonlyArray<Call>,
  { answers = {}, sends = {} }: Answers = {},
) =>
  Effect.gen(function* () {
    const items = yield* PubSub.unbounded<Item>();
    const subscribed = yield* Queue.unbounded<string>();
    const calls: Array<{ readonly action: string; readonly input: Schema.Json }> = [];
    const http = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port: 0,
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
      Subscribe: ({ action }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(items);
            yield* Queue.offer(subscribed, action);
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
      // Takes the action of the next subscription the server set up.
      subscribed: Queue.take(subscribed),
      send: (action: string, value: Schema.Json) => PubSub.publish(items, { action, value }),
    };
  });
