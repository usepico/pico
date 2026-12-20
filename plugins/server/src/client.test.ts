import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { tempDir } from "@usepico/kernel/testing";
import { connect, NotRunning, readEndpoint } from "@usepico/server/client";
import { silentDouble, withProbe, writeFile } from "../test/server.ts";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

const freePort = Effect.scoped(
  Effect.flatMap(BunHttpServer.make({ hostname: "127.0.0.1", port: 0 }), (server) =>
    server.address._tag !== "UnixPathAddress"
      ? Effect.succeed(server.address.port)
      : Effect.die("not TCP"),
  ),
);

describe("readEndpoint and connect", () => {
  it.effect(
    "fail with NotRunning when the data dir holds no server.json, when server.json is damaged, when nothing listens on its port, and when the process there answers 401 to its token",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const port = yield* freePort;
        const dir = yield* tempDir;
        const file = `${dir}/server.json`;
        const contents = [
          undefined,
          `{"port":0,"token":"${token}"}`,
          `{"port":${port},"token":"${token}"}`,
          `{"port":${endpoint.port},"token":"${token}"}`,
        ];
        const errors = yield* Effect.forEach(contents, (text) =>
          Effect.gen(function* () {
            if (text !== undefined) yield* writeFile(file, text);
            const error = yield* Effect.flip(Effect.flatMap(readEndpoint(dir), connect));
            expect(error).toBeInstanceOf(NotRunning);
            return { reason: error.reason, message: error.message };
          }),
        );
        expect(errors).toStrictEqual([
          {
            reason: { _tag: "NoServerFile", file },
            message: `pico/server is not running: ${file} does not exist`,
          },
          {
            reason: {
              _tag: "DamagedServerFile",
              file,
              problem: "port: expected a value between 1 and 65535",
            },
            message: expect.any(String),
          },
          {
            reason: { _tag: "NothingListens", port },
            message: `pico/server is not running: nothing listens on port ${port} (its server.json is left from a pico that died)`,
          },
          {
            reason: { _tag: "TokenRefused", port: endpoint.port },
            message: `pico/server is not running: the process on port ${endpoint.port} refused the token in server.json (another process now holds the port)`,
          },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fail with NotRunning, NoAnswer, when the server keeps answering pings but never answers Initialize",
    () =>
      Effect.gen(function* () {
        const endpoint = yield* silentDouble;
        const connecting = yield* Effect.forkChild(Effect.scoped(Effect.flip(connect(endpoint))));
        // Small steps let the double's answers to the client's pings arrive between ticks, so
        // that only a bound on Initialize can end the wait.
        for (let elapsed = 0; elapsed < 10_000; elapsed += 10) yield* TestClock.adjust("10 millis");
        const error = yield* Fiber.join(connecting);
        expect(error).toBeInstanceOf(NotRunning);
        expect(error.reason).toStrictEqual({
          _tag: "NoAnswer",
          port: endpoint.port,
          after: Duration.seconds(10),
        });
        expect(error.message).toBe(
          `pico/server did not answer within 10s: port ${endpoint.port} took the connection but never answered; it may be frozen`,
        );
      }).pipe(Effect.scoped),
  );
});
