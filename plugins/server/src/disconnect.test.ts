import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { connect } from "@pico/plugin-server/client";
import { rawSocket, withLoop, withProbe } from "../test/server.ts";

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";
const I1 = "01KDVDNAZ9GMVY4WD7SY5WWXHK";

const request = (id: string, tag: string, payload: Record<string, unknown>) => ({
  _tag: "Request",
  id,
  tag,
  payload,
  headers: [],
});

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
        expect(yield* Queue.size(state.feedClosed)).toBe(0);
      }).pipe(Effect.scoped),
  );

  it.effect("lets a loop run that a client started end after the client has gone", () =>
    Effect.gen(function* () {
      const { endpoint, asked, open } = yield* withLoop;
      yield* Effect.scoped(
        Effect.gen(function* () {
          const sender = yield* connect(endpoint);
          const model = { provider: "anthropic", model: "claude-fable-5" };
          expect(
            yield* sender.call("pico/loop/create", { id: S1, cwd: "/tmp/w", model }),
          ).toStrictEqual({ _tag: "Success", output: { _tag: "Created" } });
          expect(
            yield* sender.call("pico/loop/send", { session: S1, id: I1, text: "hello" }),
          ).toMatchObject({ _tag: "Success", output: { _tag: "Sent" } });
        }),
      );
      yield* asked;

      const reader = yield* connect(endpoint);
      const tail = yield* reader.subscribe("pico/transcript/tail", {});
      yield* open;
      const ended = yield* Stream.runHead(
        Stream.filter(
          tail,
          (entry) =>
            typeof entry === "object" &&
            entry !== null &&
            "kind" in entry &&
            entry.kind === "run-end",
        ),
      );
      expect(ended).toMatchObject({
        _tag: "Some",
        value: { session: S1, kind: "run-end", data: { _tag: "Done" } },
      });
    }).pipe(Effect.scoped),
  );
});
