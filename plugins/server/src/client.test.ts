import * as BunHttpServer from "@effect/platform-bun/BunHttpServer";
import { describe, expect, it } from "@effect/vitest";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as TestClock from "effect/testing/TestClock";
import { connect, NotRunning, readEndpoint } from "@pico/plugin-server/client";
import { silentDouble, tempDir, withProbe, writeFile } from "../test/server.ts";

const token = "Ol9sdx3RmZ0bXAG9P8u2a1kZtUhq2c3Vl7bMYkC7f0w";

const notRunning = (dataDir: string) =>
  Effect.flip(
    Effect.asVoid(Effect.flatMap(readEndpoint(dataDir), connect)).pipe(
      Effect.catchTag("ProtocolMismatch", Effect.die),
    ),
  );

const freePort = Effect.scoped(
  Effect.flatMap(BunHttpServer.make({ hostname: "127.0.0.1", port: 0 }), (server) =>
    server.address._tag !== "UnixPathAddress"
      ? Effect.succeed(server.address.port)
      : Effect.die("not TCP"),
  ),
);

describe("readEndpoint and connect", () => {
  it.effect("fail with NotRunning when the data dir holds no server.json", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const error = yield* notRunning(dir);
      expect(error).toBeInstanceOf(NotRunning);
      expect(error.reason).toStrictEqual({ _tag: "NoServerFile", file: `${dir}/server.json` });
      expect(error.message).toBe(`pico/server is not running: ${dir}/server.json does not exist`);
    }).pipe(Effect.scoped),
  );

  it.effect("fail with NotRunning naming the problem when server.json is damaged", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* writeFile(`${dir}/server.json`, `{"port":0,"token":"${token}"}`);
      const error = yield* notRunning(dir);
      expect(error.reason).toStrictEqual({
        _tag: "DamagedServerFile",
        file: `${dir}/server.json`,
        problem: "port: expected a value between 1 and 65535",
      });
    }).pipe(Effect.scoped),
  );

  it.effect(
    "fail with NotRunning, NothingListens, when nothing listens on the port in server.json",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const port = yield* freePort;
        yield* writeFile(`${dir}/server.json`, `{"port":${port},"token":"${token}"}`);
        const error = yield* notRunning(dir);
        expect(error.reason).toStrictEqual({ _tag: "NothingListens", port });
        expect(error.message).toBe(
          `pico/server is not running: nothing listens on port ${port} (its server.json is left from a pico that died)`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fail with NotRunning, TokenRefused, when the process on the port answers 401 to the token in server.json",
    () =>
      Effect.gen(function* () {
        const { endpoint } = yield* withProbe;
        const dir = yield* tempDir;
        yield* writeFile(`${dir}/server.json`, `{"port":${endpoint.port},"token":"${token}"}`);
        const error = yield* notRunning(dir);
        expect(error.reason).toStrictEqual({ _tag: "TokenRefused", port: endpoint.port });
        expect(error.message).toBe(
          `pico/server is not running: the process on port ${endpoint.port} refused the token in server.json (another process now holds the port)`,
        );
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
        if (!(error instanceof NotRunning)) return;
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
