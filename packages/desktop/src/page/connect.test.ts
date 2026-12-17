import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Queue from "effect/Queue";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import type { Bridge } from "@usepico/desktop/main";
import { open, rendererClient } from "@usepico/desktop/page";
import { NotRunningReason } from "@usepico/server/protocol";
import { fakeServer, token } from "../../test/server.ts";

const root = { action: "acme/app/root", input: {} };

const bridgeTo = (connection: unknown, unopened?: unknown): Bridge => ({
  connection: () => Promise.resolve(connection),
  unopened: () => Promise.resolve(unopened),
});

describe("open and rendererClient", () => {
  it.effect(
    "connect to the endpoint the main process names, carry calls and subscriptions, and hear the server close",
    () =>
      Effect.gen(function* () {
        const serverScope = yield* Scope.make();
        const server = yield* fakeServer([root]).pipe(Scope.provide(serverScope));
        const lost = yield* Deferred.make<string>();
        const hear = (problem: string) => void Deferred.doneUnsafe(lost, Exit.succeed(problem));
        const opened = yield* open(bridgeTo({ _tag: "Endpoint", endpoint: server.endpoint }), hear);
        if (opened._tag !== "Connected") throw new Error(opened.problem);
        expect(opened.client.roots).toStrictEqual([root]);
        const client = rendererClient(opened.client, hear);
        const ok = { action: "acme/app/ok", input: { n: 1 } };
        expect(yield* Effect.promise(() => client.call(ok))).toStrictEqual({
          _tag: "Success",
          output: 1,
        });
        expect(
          yield* Effect.promise(() => client.call({ action: "acme/app/fail", input: {} })),
        ).toStrictEqual({
          _tag: "Failure",
          error: { code: "failed", message: "it failed on purpose" },
        });

        const items = yield* Queue.unbounded<unknown>();
        client.subscribe(root, {
          item: (value) => void Queue.offerUnsafe(items, value),
          end: () => undefined,
        });
        expect(yield* server.subscribed).toBe(root.action);
        yield* server.send(root.action, "first");
        expect(yield* Queue.take(items)).toBe("first");
        expect(Deferred.isDoneUnsafe(lost)).toBe(false);

        // The server stops gracefully until its shutdown timeout, then closes every socket.
        yield* Effect.forkChild(Scope.close(serverScope, Exit.void));
        yield* TestClock.adjust("1 second");
        expect(yield* Deferred.await(lost)).toBe(
          "lost the connection to pico/server: its websocket closed",
        );
      }).pipe(Effect.scoped),
  );

  it.effect("pass on why the main process found no endpoint", () =>
    Effect.gen(function* () {
      const opened = yield* open(
        bridgeTo({ _tag: "Unreachable", problem: "no server.json" }),
        () => undefined,
      );
      expect(opened).toStrictEqual({ _tag: "Unreachable", problem: "no server.json" });
    }).pipe(Effect.scoped),
  );

  it.effect("ask the main process why a websocket did not open, and say it", () =>
    Effect.gen(function* () {
      const reason = yield* Schema.encodeEffect(NotRunningReason)({
        _tag: "NothingListens",
        port: 1,
      });
      const opened = yield* open(
        bridgeTo({ _tag: "Endpoint", endpoint: { port: 1, token } }, reason),
        () => undefined,
      );
      expect(opened).toStrictEqual({
        _tag: "Unreachable",
        problem:
          "pico/server is not running: nothing listens on port 1 (its server.json is left from a pico that died)",
      });
    }).pipe(Effect.scoped),
  );
});
