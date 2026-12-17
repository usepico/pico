// A stand-in pico/server: it speaks the protocol on the given port of this machine, else on a free
// one, and answers Initialize with the given roots, each Call with the output answers names for its action, else the number of
// calls so far, and each Subscribe with items the test sends once it has subscribed. Closing its scope stops it the way pico/server stops: streams end, sockets close.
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

export const fakeServer = (
  roots: ReadonlyArray<Call>,
  answers: Readonly<Record<string, Schema.Json>> = {},
  port = 0,
) =>
  Effect.gen(function* () {
    const items = yield* PubSub.unbounded<{
      readonly action: string;
      readonly value: Schema.Json;
    }>();
    const subscribed = yield* Queue.unbounded<string>();
    const calls: Array<{ readonly action: string; readonly input: Schema.Json }> = [];
    const subscriptions: Array<string> = [];
    const http = yield* BunHttpServer.make({
      hostname: "127.0.0.1",
      port,
      gracefulShutdownTimeout: "100 millis",
    });
    if (http.address._tag === "UnixPathAddress") return yield* Effect.die("not TCP");
    const handlers = ServerRpcs.toLayer({
      Initialize: () => Effect.succeed({ protocolVersion, roots }),
      Call: ({ action, input }) =>
        Effect.sync(() => {
          calls.push({ action, input });
          const answer = answers[action];
          return action === "acme/app/fail"
            ? { _tag: "Failure" as const, code: "failed" as const, message: "it failed on purpose" }
            : { _tag: "Success" as const, output: answer === undefined ? calls.length : answer };
        }),
      Subscribe: ({ action }) =>
        Stream.unwrap(
          Effect.gen(function* () {
            const subscription = yield* PubSub.subscribe(items);
            subscriptions.push(action);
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
      // The action of each subscription so far, in order.
      subscriptions,
      // Takes the action of the next subscription the server set up.
      subscribed: Queue.take(subscribed),
      send: (action: string, value: Schema.Json) => PubSub.publish(items, { action, value }),
    };
  });
