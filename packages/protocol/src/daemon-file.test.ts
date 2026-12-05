import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { NotRunning, readDaemonFile } from "@pico/protocol";

const platform = Layer.merge(BunFileSystem.layer, BunPath.layer);

describe("readDaemonFile", () => {
  it.effect(
    "reads the pid, port, token and protocol version from <home>/state/daemon.json, and fails with NotRunning when there is none",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        const missing = yield* Effect.flip(readDaemonFile(home));
        expect(missing).toBeInstanceOf(NotRunning);
        expect(missing).toMatchObject({
          _tag: "NotRunning",
          reason: { _tag: "NoDaemonFile", file: `${home}/state/daemon.json` },
          message: `there is no ${home}/state/daemon.json, so the daemon is not running`,
        });
        yield* fs.makeDirectory(`${home}/state`);
        yield* fs.writeFileString(
          `${home}/state/daemon.json`,
          '{"pid":4242,"port":50123,"token":"Ol9sdx3RmZ0bXAG9","protocolVersion":2}',
        );
        expect(yield* readDaemonFile(home)).toStrictEqual({
          pid: 4242,
          port: 50123,
          token: "Ol9sdx3RmZ0bXAG9",
          protocolVersion: 2,
        });
      }).pipe(Effect.provide(platform)),
  );
});
