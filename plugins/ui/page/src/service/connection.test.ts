import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as TestClock from "effect/testing/TestClock";
import { Connection, type ConnectionSource } from "@usepico/ui-page/front-end";

type Target = Effect.Success<ConnectionSource>;

describe("the connection to the pico a source names", () => {
  it.effect("is Disconnected with the reason from the start when its source already has one", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(
        Connection.layer(Effect.fail({ message: "could not find a home" })),
      );
      expect(yield* Context.get(context, Connection).link).toStrictEqual({
        _tag: "Disconnected",
        reason: "could not find a home",
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps opening a target while its source names the same one each second, gives it up when the source names another, and shows how the other's connection ended",
    () =>
      Effect.gen(function* () {
        const events: Array<string> = [];
        const silent = (id: string): Target => ({
          id,
          open: Effect.suspend(() => {
            events.push(`open ${id}`);
            return Effect.never;
          }).pipe(Effect.onInterrupt(() => Effect.sync(() => events.push(`give up ${id}`)))),
        });
        const closed = yield* Deferred.make<string>();
        const client = { call: () => Effect.never, subscribe: () => Effect.never };
        let named = () => silent("a");
        const context = yield* Layer.build(Connection.layer(Effect.sync(() => named())));
        const { link } = Context.get(context, Connection);

        yield* TestClock.adjust("10 seconds");
        expect(events).toStrictEqual(["open a"]);
        expect(yield* link).toStrictEqual({ _tag: "Connecting" });

        named = () => ({
          id: "b",
          open: Effect.succeed({ client, closed: Deferred.await(closed) }),
        });
        yield* TestClock.adjust("1 second");
        expect(events).toStrictEqual(["open a", "give up a"]);
        expect(yield* link).toMatchObject({ _tag: "Connected", client });

        named = () => silent("c");
        yield* Deferred.succeed(closed, "the relay hung up");
        yield* Effect.yieldNow;
        expect(yield* link).toStrictEqual({
          _tag: "Disconnected",
          reason: "lost the connection to pico/server: the relay hung up",
        });
      }).pipe(Effect.scoped),
  );
});
