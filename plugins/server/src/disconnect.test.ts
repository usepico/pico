import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import { connect, Disconnected, type Endpoint } from "@usepico/server/client";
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

// Connects in a scope of its own, which close closes the way the desktop window does when its
// websocket drops.
const connected = (endpoint: Endpoint) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const client = yield* connect(endpoint).pipe(Scope.provide(scope));
    return { client, close: Scope.close(scope, Exit.void) };
  });

const endsDisconnected = <A, E, R>(effect: Effect.Effect<A, E, R>) =>
  Effect.gen(function* () {
    const error = yield* Effect.flip(effect);
    expect(error).toBeInstanceOf(Disconnected);
    expect(error).toMatchObject({
      message: "lost the connection to pico/server: the connection closed",
    });
  });

describe("the client of a connection whose scope closes", () => {
  it.effect("ends a call that waits for its answer, and a later call, with Disconnected", () =>
    Effect.gen(function* () {
      const { endpoint, state } = yield* withProbe;
      const { client, close } = yield* connected(endpoint);
      const waiting = yield* Effect.forkChild(client.call("test/probe/slow", {}));
      yield* Deferred.await(state.slowStarted);
      yield* close;
      yield* endsDisconnected(Fiber.join(waiting));
      yield* endsDisconnected(client.call("test/probe/echo", { text: "late" }));
    }).pipe(Effect.scoped),
  );

  it.effect(
    "ends a subscription that waits for Ready, and a later subscription, with Disconnected",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const { client, close } = yield* connected(endpoint);
        const waiting = yield* Effect.forkChild(
          client.subscribe("test/probe/feed", { name: "waiting" }),
        );
        expect(yield* Queue.take(state.feedStarted)).toBe("waiting");
        yield* close;
        yield* endsDisconnected(Fiber.join(waiting));
        yield* endsDisconnected(client.subscribe("test/probe/feed", { name: "late" }));
      }).pipe(Effect.scoped),
  );

  it.effect("ends an open subscription with Disconnected, after the items it got", () =>
    Effect.gen(function* () {
      const { endpoint, state } = yield* withProbe;
      yield* Deferred.succeed(state.gate, undefined);
      const { client, close } = yield* connected(endpoint);
      const items = yield* client.subscribe("test/probe/feed", { name: "open" });
      const got = yield* Queue.unbounded<unknown>();
      const reading = yield* Effect.forkChild(
        Stream.runForEach(items, (item) => Queue.offer(got, item)),
      );
      yield* PubSub.publish(state.published, "one");
      expect(yield* Queue.take(got)).toBe("open: one");
      yield* close;
      yield* endsDisconnected(Fiber.join(reading));
    }).pipe(Effect.scoped),
  );
});

describe("the client of an open connection", () => {
  it.effect(
    "leaves a call its caller interrupts and a subscription whose scope its caller closes interrupted, and ends both on the server",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        yield* Deferred.succeed(state.gate, undefined);
        const client = yield* connect(endpoint);
        const calling = yield* Effect.forkChild(client.call("test/probe/slow", {}));
        yield* Deferred.await(state.slowStarted);
        yield* Fiber.interrupt(calling);
        yield* Deferred.await(state.slowInterrupted);
        const called = yield* Fiber.await(calling);
        expect(Exit.isFailure(called) && Cause.hasInterruptsOnly(called.cause)).toBe(true);

        const scope = yield* Scope.make();
        const items = yield* client
          .subscribe("test/probe/feed", { name: "left" })
          .pipe(Scope.provide(scope));
        yield* Scope.close(scope, Exit.void);
        expect(yield* Queue.take(state.feedClosed)).toBe("left");
        const read = yield* Effect.exit(Stream.runDrain(items));
        expect(Exit.isFailure(read) && Cause.hasInterruptsOnly(read.cause)).toBe(true);
      }).pipe(Effect.scoped),
  );
});
