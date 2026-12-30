import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { tempDir } from "@usepico/kernel/testing";
import { fakeDevices } from "../test/fake-devices.ts";
import { boot } from "../test/pico.ts";
import { scriptedRelay } from "../test/scripted-relay.ts";
import { until } from "../test/time.ts";

// A pico whose relay says it has a connection, whose pico/devices is the test's, and the two websockets
// that pico then holds: the relay's and the ticket's.
const connected = Effect.gen(function* () {
  const relay = yield* scriptedRelay;
  const devices = yield* fakeDevices;
  yield* boot(yield* tempDir, relay.url, undefined, devices.definition);
  yield* until(() => relay.peer("control") !== undefined);
  relay.announce("c1");
  yield* until(() => relay.peer("c1") !== undefined);
  return { relay, devices };
});

describe("pico/relay's pipe to a ticket's websocket", { timeout: 20_000 }, () => {
  it.effect(
    "passes what each end sends to the other in order, also what the relay sent before the ticket's websocket opened",
    () =>
      Effect.gen(function* () {
        const { relay, devices } = yield* connected;
        for (const text of ["one", "two", "three"]) relay.peer("c1")?.socket.send(text);
        yield* devices.open;
        yield* until(() => devices.events.length === 3 && devices.socket() !== undefined);
        expect(devices.events).toStrictEqual(["message one", "message two", "message three"]);
        devices.socket()?.send("back");
        yield* until(() => relay.peer("c1")?.events.length === 1);
        expect(relay.peer("c1")?.events).toStrictEqual(["message back"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the relay's websocket with a normal close, after the last frame, when the ticket's ends with one",
    () =>
      Effect.gen(function* () {
        const { relay, devices } = yield* connected;
        yield* devices.open;
        yield* until(() => devices.socket() !== undefined);
        devices.socket()?.send("the reason");
        devices.socket()?.close(1000);
        yield* until(() => relay.peer("c1")?.events.length === 2);
        expect(relay.peer("c1")?.events).toStrictEqual(["message the reason", "close 1000"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ends the relay's websocket at once, with no close frame, when the ticket's ends without one",
    () =>
      Effect.gen(function* () {
        const { relay, devices } = yield* connected;
        yield* devices.open;
        yield* until(() => devices.socket() !== undefined);
        devices.socket()?.terminate();
        yield* until(() => relay.peer("c1")?.events.length === 1);
        expect(relay.peer("c1")?.events).toStrictEqual(["close 1006"]);
      }).pipe(Effect.scoped),
  );

  it.effect("ends the ticket's websocket when the relay's ends, after what it sent first", () =>
    Effect.gen(function* () {
      const { relay, devices } = yield* connected;
      yield* devices.open;
      yield* until(() => devices.socket() !== undefined);
      relay.peer("c1")?.socket.send("last");
      relay.peer("c1")?.socket.close(1000);
      yield* until(() => devices.events.length === 2);
      expect(devices.events).toStrictEqual(["message last", "close 1000"]);
    }).pipe(Effect.scoped),
  );
});
