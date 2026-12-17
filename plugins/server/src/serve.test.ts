import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Logger from "effect/Logger";
import * as References from "effect/References";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import server from "@usepico/server";
import { connect, Disconnected, readEndpoint } from "@usepico/server/client";
import {
  bootIn,
  exists,
  fileText,
  modeOf,
  refused,
  statusOf,
  tempDir,
  withProbe,
  writeFile,
} from "../test/server.ts";

describe("pico/server", () => {
  it.effect(
    "writes server.json with its port and a 43-character token for its owner only once every plugin is set up",
    () =>
      Effect.gen(function* () {
        const { dataDir, endpoint, statuses } = yield* withProbe;
        expect(endpoint.token).toMatch(/^[\w-]{43}$/u);
        expect(yield* modeOf(`${dataDir}/server.json`)).toBe(0o600);
        expect(statuses.map(({ status }) => status._tag)).toStrictEqual(["On", "On"]);
        const client = yield* connect(endpoint);
        expect(yield* client.call("test/probe/echo", { text: "hi" })).toStrictEqual({
          _tag: "Success",
          output: { text: "hi" },
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has written server.json and listens by the time the kernel's boot returns, so a client connects at once",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const dataDir = `${root}/server`;
        yield* FileSystem.FileSystem.use((fs) => fs.makeDirectory(dataDir));
        yield* Layer.build(
          Kernel.layer({
            plugins: [
              {
                definition: server,
                settings: {},
                paths: { data: dataDir, user: `${root}/user`, homedir: `${root}/home` },
              },
            ],
          }),
        );
        const client = yield* connect(yield* readEndpoint(dataDir));
        expect(yield* client.call("pico/server/nothing", {})).toMatchObject({
          _tag: "Failure",
          code: "invalid",
        });
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
  );

  it.effect(
    "fails its started handler when it cannot write server.json, so the kernel logs the failure for pico/server and its boot goes on",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const dataDir = `${root}/server`;
        yield* FileSystem.FileSystem.use((fs) =>
          Effect.andThen(fs.makeDirectory(dataDir), fs.chmod(dataDir, 0o500)),
        );
        const warnings: Array<{ readonly plugin: unknown; readonly error: unknown }> = [];
        const capture = Logger.layer([
          Logger.make<unknown, void>(({ logLevel, cause, fiber }) => {
            if (logLevel === "Warn")
              warnings.push({
                plugin: fiber.getRef(References.CurrentLogAnnotations)["plugin"],
                error: Cause.squash(cause),
              });
          }),
        ]);
        yield* Layer.build(
          Kernel.layer({
            plugins: [
              {
                definition: server,
                settings: {},
                paths: { data: dataDir, user: `${root}/user`, homedir: `${root}/home` },
              },
            ],
          }),
        ).pipe(Effect.provide(capture));
        expect(yield* exists(`${dataDir}/server.json`)).toBe(false);
        expect(warnings).toMatchObject([
          {
            plugin: "pico/server",
            error: {
              _tag: "PlatformError",
              reason: { _tag: "PermissionDenied", method: "writeFile" },
            },
          },
        ]);
      }).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer)),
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
    "answers a Call with the kernel's outcome: the output, invalid input, an unknown action, and a timeout",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const client = yield* connect(endpoint);
        expect(yield* client.call("test/probe/echo", { text: 3 })).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: expect.any(String),
        });
        expect(yield* client.call("test/probe/nothing", {})).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message: "action test/probe/nothing not found: no plugin that is on defines it",
        });
        const slow = yield* Effect.forkChild(
          client.call("test/probe/slow", {}, { timeout: Duration.millis(50) }),
        );
        yield* Deferred.await(state.slowStarted);
        yield* TestClock.adjust("50 millis");
        expect(yield* Fiber.join(slow)).toStrictEqual({
          _tag: "Failure",
          code: "timeout",
          message: expect.any(String),
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers a Call whose timeout is zero or infinite with Failure invalid, and sends a fraction of a millisecond as a whole one",
    () =>
      Effect.gen(function* () {
        const { endpoint, state } = yield* withProbe;
        const client = yield* connect(endpoint);
        const echo = { text: "hi" };
        expect(
          yield* client.call("test/probe/echo", echo, { timeout: Duration.zero }),
        ).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message:
            "invalid timeout for test/probe/echo: pico/server needs a finite timeout above zero, not 0",
        });
        expect(
          yield* client.call("test/probe/echo", echo, { timeout: Duration.infinity }),
        ).toStrictEqual({
          _tag: "Failure",
          code: "invalid",
          message:
            "invalid timeout for test/probe/echo: pico/server needs a finite timeout above zero, not Infinity",
        });
        const slow = yield* Effect.forkChild(
          client.call("test/probe/slow", {}, { timeout: Duration.micros(500n) }),
        );
        yield* Deferred.await(state.slowStarted);
        yield* TestClock.adjust("1 millis");
        expect(yield* Fiber.join(slow)).toMatchObject({ _tag: "Failure", code: "timeout" });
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
    "leaves a server.json that holds its token with another port in place when its scope closes",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const scope = yield* Scope.make();
        const { dataDir, endpoint } = yield* bootIn(scope, root);
        const other = `{"port":${endpoint.port === 1 ? 2 : 1},"token":"${endpoint.token}"}`;
        yield* writeFile(`${dataDir}/server.json`, other);
        yield* Scope.close(scope, Exit.void);
        expect(yield* fileText(`${dataDir}/server.json`)).toBe(other);
      }).pipe(Effect.scoped),
  );

  it.effect("leaves a server.json that holds another token in place when its scope closes", () =>
    Effect.gen(function* () {
      const root = yield* tempDir;
      const scope = yield* Scope.make();
      const { dataDir } = yield* bootIn(scope, root);
      const other = `{"port":1,"token":"${"a".repeat(43)}"}`;
      yield* writeFile(`${dataDir}/server.json`, other);
      yield* Scope.close(scope, Exit.void);
      expect(yield* fileText(`${dataDir}/server.json`)).toBe(other);
      expect(yield* readEndpoint(dataDir)).toStrictEqual({ port: 1, token: "a".repeat(43) });
    }).pipe(Effect.scoped),
  );
});
