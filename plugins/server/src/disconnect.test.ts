import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { connect } from "@usepico/server/client";
import { rawSocket, request, withProbe } from "../test/server.ts";

describe("pico/server on a client disconnect", () => {
  it.effect(
    "interrupts the calls and closes the subscriptions of a client whose socket drops, and leaves the other clients served",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        yield* Deferred.succeed(state.gate, undefined);
        const leaving = yield* rawSocket(endpoint, [
          request("1", "Call", { action: "test/probe/slow", input: {} }),
          request("2", "Subscribe", { action: "test/probe/feed", input: { name: "first" } }),
        ]);
        yield* Deferred.await(state.slowStarted);
        expect(yield* Queue.take(state.feedSetUp)).toBe("first");
        const second = yield* connect(endpoint);
        const items = yield* second.subscribe("test/probe/feed", { name: "second" });
        expect(yield* Queue.take(state.feedSetUp)).toBe("second");

        yield* leaving.drop;
        yield* Deferred.await(state.slowInterrupted);
        expect(yield* Queue.take(state.feedClosed)).toBe("first");

        expect(yield* second.call("test/probe/echo", { text: "still here" })).toStrictEqual({
          _tag: "Success",
          output: { text: "still here" },
        });
        yield* PubSub.publish(state.published, "after");
        expect(yield* Stream.runCollect(Stream.take(items, 1))).toStrictEqual(["second: after"]);
        const third = yield* connect(endpoint);
        expect(yield* third.call("test/probe/echo", { text: "new" })).toStrictEqual({
          _tag: "Success",
          output: { text: "new" },
        });
      }).pipe(Effect.scoped),
  );
});
