import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { connect } from "@pico/plugin-server/client";
import { withProbe } from "../test/server.ts";

const settle = Effect.repeat(Effect.yieldNow, { times: 100 });

describe("pico/server Subscribe", () => {
  it.effect(
    "answers Ready only once the action's setup has finished, and then every item published after subscribe returns",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const client = yield* connect(endpoint);
        const subscribing = yield* Effect.forkChild(
          client.subscribe("test/probe/feed", { name: "a" }),
        );
        expect(yield* Queue.take(state.feedStarted)).toBe("a");
        yield* client.call("test/probe/echo", { text: "a round trip on the same socket" });
        yield* settle;
        expect(subscribing.pollUnsafe()).toBeUndefined();

        yield* Deferred.succeed(state.gate, undefined);
        const items = yield* Fiber.join(subscribing);
        yield* PubSub.publish(state.published, "one");
        yield* PubSub.publish(state.published, "two");
        expect(yield* Stream.runCollect(Stream.take(items, 2))).toStrictEqual(["a: one", "a: two"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the server's side of a subscription that is interrupted before Ready, while the caller's scope stays open",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const client = yield* connect(endpoint);
        const subscribing = yield* Effect.forkChild(
          client.subscribe("test/probe/feed", { name: "abandoned" }),
        );
        expect(yield* Queue.take(state.feedStarted)).toBe("abandoned");
        yield* Fiber.interrupt(subscribing);
        expect(yield* Queue.take(state.feedClosed)).toBe("abandoned");
      }).pipe(Effect.scoped),
  );

  it.effect("fails a denied or invalid subscription with the kernel's reason and no stream", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* withProbe;
      const client = yield* connect(endpoint);
      const denied = yield* Effect.flip(client.subscribe("test/probe/secret", {}));
      expect(denied._tag === "ActionFailed" && denied.reason).toMatchObject({
        _tag: "Denied",
        message: "the probe keeps its secret",
      });
      const invalid = yield* Effect.flip(client.subscribe("test/probe/feed", { name: 3 }));
      expect(invalid._tag === "ActionFailed" && invalid.reason._tag).toBe("Invalid");
    }).pipe(Effect.scoped),
  );
});
