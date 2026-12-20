import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Logger from "effect/Logger";
import * as Scope from "effect/Scope";
import { tempDir } from "@usepico/kernel/testing";
import { connect } from "@usepico/server/client";
import { bootIn, chmod, fileText, modeOf, occupy, writeFile } from "../test/server.ts";

// Boots pico/server in root, reads its endpoint, and stops it.
const restarted = (root: string) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const { dataDir, endpoint } = yield* bootIn(scope, root);
    yield* Scope.close(scope, Exit.void);
    return { dataDir, endpoint };
  });

describe("pico/server across restarts", () => {
  it.effect(
    "listens on the port and token it used last time, which it keeps in last-endpoint.json for its owner only, and makes a new token when last-endpoint.json does not hold an endpoint",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const first = yield* restarted(root);
        expect(yield* modeOf(`${first.dataDir}/last-endpoint.json`)).toBe(0o600);
        const scope = yield* Scope.make();
        const { endpoint } = yield* bootIn(scope, root);
        expect(endpoint).toStrictEqual(first.endpoint);
        const client = yield* connect(endpoint);
        expect(yield* client.call("pico/server/nothing", {})).toMatchObject({
          _tag: "Failure",
          code: "invalid",
        });
        yield* Scope.close(scope, Exit.void);
        yield* writeFile(`${first.dataDir}/last-endpoint.json`, `{"port":1,"token":"short"}`);
        const fresh = (yield* restarted(root)).endpoint;
        expect(fresh.token).toMatch(/^[\w-]{43}$/u);
        expect(fresh.port).not.toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "listens on another port with the same token when another listener holds the port it used last time, and keeps the new port",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const first = yield* restarted(root);
        const held = yield* Scope.make();
        yield* occupy(first.endpoint.port).pipe(Scope.provide(held));
        const second = yield* restarted(root);
        expect(second.endpoint.token).toBe(first.endpoint.token);
        expect(second.endpoint.port).not.toBe(first.endpoint.port);
        yield* Scope.close(held, Exit.void);
        expect((yield* restarted(root)).endpoint).toStrictEqual(second.endpoint);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "fails its started handler and listens nowhere when last-endpoint.json cannot be read, leaving it in place, or when it cannot write its endpoint files",
    () =>
      Effect.gen(function* () {
        const root = yield* tempDir;
        const { dataDir } = yield* restarted(root);
        const file = `${dataDir}/last-endpoint.json`;
        const kept = yield* fileText(file);
        const warnings: Array<unknown> = [];
        const capture = Logger.layer([
          Logger.make<unknown, void>(({ logLevel, cause }) => {
            if (logLevel === "Warn") warnings.push(Cause.squash(cause));
          }),
        ]);
        const failedBoot = Effect.gen(function* () {
          const scope = yield* Scope.make();
          const error = yield* Effect.flip(bootIn(scope, root)).pipe(Effect.provide(capture));
          expect(error.reason).toStrictEqual({
            _tag: "NoServerFile",
            file: `${dataDir}/server.json`,
          });
          yield* Scope.close(scope, Exit.void);
        });
        yield* chmod(file, 0);
        yield* failedBoot;
        yield* chmod(file, 0o600);
        expect(yield* fileText(file)).toBe(kept);
        yield* chmod(dataDir, 0o500);
        yield* failedBoot;
        yield* chmod(dataDir, 0o700);
        expect(warnings).toMatchObject([
          { _tag: "PlatformError", reason: { _tag: "PermissionDenied", method: "readFile" } },
          { _tag: "PlatformError", reason: { _tag: "PermissionDenied", method: "writeFile" } },
        ]);
      }).pipe(Effect.scoped),
  );
});
