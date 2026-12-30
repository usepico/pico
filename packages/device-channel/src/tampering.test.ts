import { assert, describe, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { flipByte, joined, through } from "../test/ends.ts";
import { type PipeOptions, pipeRelay } from "../test/pipe-relay.ts";

type End = "client" | "server";
type Alter = NonNullable<PipeOptions["alter"]>;

// An end's handshake message and its auth frame or auth reply come before its records.
const firstRecord = 2;

const from =
  (end: End, alter: Alter): Alter =>
  (sender, data, index) =>
    sender === end && index >= firstRecord ? alter(sender, data, index - firstRecord) : [data];

const flipping: Alter = (_from, data, index) => [index === 1 ? flipByte(data) : data];
const repeating: Alter = (_from, data, index) => (index === 0 ? [data, data] : [data]);
const swapping = (): Alter => {
  let kept: string | Uint8Array = "";
  return (_from, data, index) => {
    if (index === 1) {
      kept = data;
      return [];
    }
    return index === 2 ? [data, kept] : [data];
  };
};

const cases = [
  { does: "flips a byte of the second record", alter: () => flipping },
  { does: "repeats the first record", alter: () => repeating },
  { does: "swaps the second and third records", alter: swapping },
];

const directions = [
  { sender: "client", receiver: "server" },
  { sender: "server", receiver: "client" },
] as const;

describe.each(directions)("a relay between a $sender sending and a $receiver reading", (ends) => {
  it.effect.each(cases)(
    "that $does ends the channel: the reader gets the first message, then only failures, and its websocket is closed",
    ({ alter }) => {
      const relay = pipeRelay({ alter: from(ends.sender, alter()) });
      return Effect.gen(function* () {
        const channel = yield* joined;
        const { write } = channel[ends.sender];
        const { pull } = channel[ends.receiver];
        for (const text of ["first", "second", "third"]) yield* write(text);

        const received = [...(yield* pull)];
        const failures = yield* Effect.replicateEffect(Effect.flip(pull), 3);

        assert.deepStrictEqual(received, ["first"]);
        assert.deepStrictEqual(
          failures.map((error) => error.reason._tag),
          ["SocketReadError", "SocketReadError", "SocketReadError"],
        );
        assert.strictEqual(relay.closedWith(ends.receiver), 1000);
        yield* Effect.flip(channel[ends.receiver].write("after"));
      }).pipe(through(relay));
    },
  );

  it.effect.each([
    { does: "flips a byte of the second record", alter: flipping },
    { does: "repeats the first record", alter: repeating },
  ])("that $does in one batch ends the channel right after the first message", ({ alter }) => {
    const relay = pipeRelay({ alter: from(ends.sender, alter) });
    return Effect.gen(function* () {
      const channel = yield* joined;
      relay.hold();
      for (const text of ["first", "second", "third"]) yield* channel[ends.sender].write(text);
      relay.release();

      assert.deepStrictEqual([...(yield* channel[ends.receiver].pull)], ["first"]);
      yield* Effect.flip(channel[ends.receiver].pull);
    }).pipe(through(relay));
  });

  it.effect("that turns a record into text ends the channel", () => {
    const relay = pipeRelay({ alter: from(ends.sender, () => ["first"]) });
    return Effect.gen(function* () {
      const channel = yield* joined;
      yield* channel[ends.sender].write("first");
      const error = yield* Effect.flip(channel[ends.receiver].pull);
      assert.strictEqual(error.reason._tag, "SocketReadError");
      assert.strictEqual(relay.closedWith(ends.receiver), 1000);
    }).pipe(through(relay));
  });
});
