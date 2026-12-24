import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as PubSub from "effect/PubSub";
import * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { tempDir } from "@usepico/kernel/testing";
import { connect, Disconnected, type Endpoint } from "@usepico/server/client";
import {
  bootIn,
  exists,
  fileText,
  modeOf,
  refused,
  statusOf,
  watchedClient,
  withProbe,
  writeFile,
} from "../test/server.ts";

describe("pico/server", () => {
  it.effect(
    "writes server.json with its port and a 43-character token for its owner only once every plugin is set up, and listens by the time the kernel's boot returns",
    () =>
      Effect.gen(function* () {
        const { dataDir, endpoint } = yield* withProbe;
        expect(endpoint.token).toMatch(/^[\w-]{43}$/u);
        expect(yield* modeOf(`${dataDir}/server.json`)).toBe(0o600);
        yield* connect(endpoint);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers 401 to a request without its token or with another, and 404 to its token on a path other than /rpc",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const { port, token } = endpoint;
        expect(yield* statusOf(port, "/")).toBe(401);
        expect(yield* statusOf(port, "/rpc")).toBe(401);
        expect(yield* statusOf(port, "/rpc?token=")).toBe(401);
        expect(yield* statusOf(port, `/rpc?token=${token.slice(1)}x`)).toBe(401);
        expect(yield* statusOf(port, `/?token=${token}`)).toBe(404);
        expect(yield* statusOf(port, `/rpcx?token=${token}`)).toBe(404);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a Call with the kernel's outcome: the output, invalid input, an unknown action, and a timeout, which the client sends in whole milliseconds and answers with Failure invalid when it is zero or infinite",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const client = yield* connect(endpoint);
        const echo = { text: "hi" };
        const badTimeout = (shown: string) => ({
          _tag: "Failure",
          code: "invalid",
          message: `invalid timeout for test/probe/echo: pico/server needs a finite timeout above zero, not ${shown}`,
        });
        expect(
          yield* Effect.all([
            client.call("test/probe/echo", echo),
            client.call("test/probe/echo", { text: 3 }),
            client.call("test/probe/nothing", {}),
            client.call("test/probe/echo", echo, { timeout: Duration.zero }),
            client.call("test/probe/echo", echo, { timeout: Duration.infinity }),
          ]),
        ).toStrictEqual([
          { _tag: "Success", output: echo },
          { _tag: "Failure", code: "invalid", message: expect.any(String) },
          {
            _tag: "Failure",
            code: "invalid",
            message: "action test/probe/nothing not found: no plugin that is on defines it",
          },
          badTimeout("0"),
          badTimeout("Infinity"),
        ]);
        const slow = yield* Effect.forkChild(
          client.call("test/probe/slow", {}, { timeout: Duration.micros(500n) }),
        );
        yield* Deferred.await(state.slowStarted);
        yield* TestClock.adjust("1 millis");
        expect(yield* Fiber.join(slow)).toStrictEqual({
          _tag: "Failure",
          code: "timeout",
          message: expect.any(String),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "compresses a long answer and a long subscribed item to a client that offers permessage-deflate, and sends both uncompressed to one that does not",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        yield* Deferred.succeed(state.gate, undefined);
        const echo = { text: "a line of tool output\n".repeat(50_000) };
        const answered = (perMessageDeflate: boolean) =>
          Effect.gen(function* () {
            const { client, wire } = yield* watchedClient(endpoint, perMessageDeflate);
            expect(yield* client.call("test/probe/echo", echo)).toStrictEqual({
              _tag: "Success",
              output: echo,
            });
            const { head, size: call } = yield* wire;
            const items = yield* client.subscribe("test/probe/feed", { name: "a" });
            yield* PubSub.publish(state.published, echo.text);
            expect(yield* Stream.runCollect(Stream.take(items, 1))).toStrictEqual([
              `a: ${echo.text}`,
            ]);
            return { head, call, subscribe: (yield* wire).size - call };
          }).pipe(Effect.scoped);
        const deflated = yield* answered(true);
        const plain = yield* answered(false);
        expect(deflated.head).toMatch(/^sec-websocket-extensions: permessage-deflate/imu);
        expect(plain.head).not.toMatch(/^sec-websocket-extensions:/imu);
        expect(plain.call).toBeGreaterThan(echo.text.length);
        expect(deflated.call).toBeLessThan(0.4 * plain.call);
        expect(plain.subscribe).toBeGreaterThan(echo.text.length);
        expect(deflated.subscribe).toBeLessThan(0.4 * plain.subscribe);
      }).pipe(Effect.scoped),
  );
});

describe("pico/server shutdown", () => {
  it.effect(
    "removes server.json, closes every connection and stops listening when its scope closes",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const scope = yield* Scope.make();
        const { dataDir, endpoint } = yield* bootIn(scope, root);
        const client = yield* connect(endpoint);
        yield* Scope.close(scope, Exit.void);
        expect(yield* exists(`${dataDir}/server.json`)).toBe(false);
        expect(yield* refused(endpoint.port)).toBe(true);
        const error = yield* Effect.flip(client.call("pico/transcript/list", {}));
        expect(error).toBeInstanceOf(Disconnected);
        expect(error.message).toMatch(/^lost the connection to pico\/server: /u);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves a server.json that holds another token in place when its scope closes, and one that holds its token with another port",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        for (const other of [
          () => `{"port":1,"token":"${"a".repeat(43)}"}`,
          ({ port, token }: Endpoint) => `{"port":${port === 1 ? 2 : 1},"token":"${token}"}`,
        ]) {
          const scope = yield* Scope.make();
          const { dataDir, endpoint } = yield* bootIn(scope, root);
          const text = other(endpoint);
          yield* writeFile(`${dataDir}/server.json`, text);
          yield* Scope.close(scope, Exit.void);
          expect(yield* fileText(`${dataDir}/server.json`)).toBe(text);
        }
      }).pipe(Effect.scoped),
  );
});
