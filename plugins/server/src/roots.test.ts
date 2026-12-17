import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { connect } from "@usepico/server/client";
import { appendsRoots, booted, failsRoots, hangsRoots, rawExits } from "../test/server.ts";

const initialize = (protocolVersion: number) => ({
  _tag: "Request",
  id: "1",
  tag: "Initialize",
  payload: { protocolVersion },
  headers: [],
});

const answered = (value: unknown) => ({
  _tag: "Exit",
  requestId: "1",
  exit: { _tag: "Success", value },
});

const root = (plugin: string) => ({ action: `${plugin}/root`, input: {} });

describe("pico/server roots", () => {
  it.effect(
    "answers Initialize with protocol version 2 and no roots when no plugin handles the roots hook",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* booted();
        expect(yield* rawExits(endpoint, [initialize(2)])).toStrictEqual([
          answered({ protocolVersion: 2, roots: [] }),
        ]);
        expect((yield* connect(endpoint)).roots).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers the call a plugin appends to the roots hook as the client's roots", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted([appendsRoots("acme/uiroot", [root("acme/uiroot")])]);
      expect(yield* rawExits(endpoint, [initialize(2)])).toStrictEqual([
        answered({
          protocolVersion: 2,
          roots: [{ action: "acme/uiroot/root", input: {} }],
        }),
      ]);
      expect((yield* connect(endpoint)).roots).toStrictEqual([
        { action: "acme/uiroot/root", input: {} },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers the calls of every plugin on the roots hook in plugin-name order, the same on each Initialize",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* booted([
          appendsRoots("acme/b", [root("acme/b")]),
          appendsRoots("acme/a", [root("acme/a")]),
        ]);
        const both = [
          { action: "acme/a/root", input: {} },
          { action: "acme/b/root", input: {} },
        ];
        expect((yield* connect(endpoint)).roots).toStrictEqual(both);
        expect((yield* connect(endpoint)).roots).toStrictEqual(both);
      }).pipe(Effect.scoped),
  );

  it.effect("answers the calls of the other plugins when one plugin's roots handler fails", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted([
        failsRoots("acme/a"),
        appendsRoots("acme/b", [root("acme/b")]),
      ]);
      expect((yield* connect(endpoint)).roots).toStrictEqual([
        { action: "acme/b/root", input: {} },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves out every call of a roots handler that returns a call the hook's schema rejects",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* booted([
          appendsRoots("acme/a", [root("acme/a")]),
          appendsRoots("acme/b", [root("acme/b"), { action: "notes", input: {} }]),
          appendsRoots("acme/c", [{ action: "acme/x/y", input: [] }]),
        ]);
        expect((yield* connect(endpoint)).roots).toStrictEqual([
          { action: "acme/a/root", input: {} },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("answers each call with only its action and input when a handler adds other keys", () =>
    Effect.gen(function* () {
      const { endpoint } = yield* booted([
        appendsRoots("acme/a", [{ action: "acme/a/root", input: {}, metadata: "x" }]),
      ]);
      expect((yield* connect(endpoint)).roots).toStrictEqual([
        { action: "acme/a/root", input: {} },
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "answers no roots once the roots hook runs past 5 seconds and not before, and the client still connects",
    () =>
      Effect.gen(function* () {
        const started = yield* Deferred.make<void>();
        const { endpoint } = yield* booted([
          hangsRoots("acme/a", started),
          appendsRoots("acme/b", [root("acme/b")]),
        ]);
        const connecting = yield* Effect.forkChild(connect(endpoint));
        yield* Deferred.await(started);
        // Small steps let the client's pings and their answers pass between ticks.
        for (let elapsed = 0; elapsed < 4_990; elapsed += 10) yield* TestClock.adjust("10 millis");
        expect(connecting.pollUnsafe()).toBeUndefined();
        yield* TestClock.adjust("10 millis");
        const client = yield* Fiber.join(connecting);
        expect(client.roots).toStrictEqual([]);
        expect(yield* client.call("acme/b/root", {})).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: "action acme/b/root not found: no plugin that is on defines it",
        });
      }).pipe(Effect.scoped),
  );
});
