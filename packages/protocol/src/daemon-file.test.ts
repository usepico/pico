import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as BunPath from "@effect/platform-bun/BunPath";
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import { NotRunning, readDaemonFile } from "@pico/protocol";

const platform = Layer.merge(BunFileSystem.layer, BunPath.layer);

const token = "Ol9sdx3RmZ0bXAG9-l9sdx3RmZ0bXAG9_l9sdx3RmZ0";

const written = { pid: 4242, port: 50123, token, protocolVersion: 2 };

const jsonOf = (fields: object) => JSON.stringify(fields);

const without = (key: keyof typeof written) =>
  jsonOf(Object.fromEntries(Object.entries(written).filter(([name]) => name !== key)));

const withField = (key: keyof typeof written, value: unknown) =>
  jsonOf({ ...written, [key]: value });

const outcomeOf = (home: string) =>
  readDaemonFile(home).pipe(
    Effect.match({
      onSuccess: (contents) => ({ contents }),
      onFailure: (error) => ({ reason: error.reason, message: error.message }),
    }),
  );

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
          message: `the daemon is not running: ${home}/state/daemon.json does not exist`,
        });
        yield* fs.makeDirectory(`${home}/state`);
        yield* fs.writeFileString(`${home}/state/daemon.json`, jsonOf(written));
        expect(yield* readDaemonFile(home)).toStrictEqual(written);
        yield* fs.writeFileString(
          `${home}/state/daemon.json`,
          jsonOf({ ...written, url: "ws://127.0.0.1:50123/rpc" }),
        );
        expect(yield* readDaemonFile(home)).toStrictEqual(written);
      }).pipe(Effect.provide(platform)),
  );

  it.effect(
    "fails with NotRunning for a damaged daemon.json, naming the file and what is wrong on one line, never what the file holds",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        const file = `${home}/state/daemon.json`;
        yield* fs.makeDirectory(`${home}/state`);
        const read = outcomeOf(home);
        const holding = (text: string) => Effect.andThen(fs.writeFileString(file, text), read);
        const damaged = (problem: string) => ({
          reason: { _tag: "DamagedDaemonFile", file, problem },
          message: `cannot reach the daemon: ${file} is damaged (${problem})`,
        });
        const tokenProblem = "token: expected the 43 base64url characters of a token";
        const cases: ReadonlyArray<readonly [string, string]> = [
          ["", "it is empty"],
          [" \n", "it is empty"],
          ['{"pid":4242,', "it is not JSON"],
          ["[]", "expected object"],
          [without("pid"), "pid: missing key"],
          [without("port"), "port: missing key"],
          [without("token"), "token: missing key"],
          [without("protocolVersion"), "protocolVersion: missing key"],
          [withField("port", 0), "port: expected a value between 1 and 65535"],
          [withField("port", 70_000), "port: expected a value between 1 and 65535"],
          [withField("port", 501.5), "port: expected an integer"],
          [withField("port", "50123"), "port: expected number"],
          [withField("pid", -7), "pid: expected a value greater than 0"],
          [withField("protocolVersion", 0), "protocolVersion: expected a value greater than 0"],
          [withField("token", token.slice(1)), tokenProblem],
          [withField("token", `${token}A`), tokenProblem],
          [withField("token", `${token.slice(1)}=`), tokenProblem],
          [withField("token", `${token.slice(1)}/`), tokenProblem],
        ];
        for (const [text, problem] of cases)
          expect({ text, ...(yield* holding(text)) }).toStrictEqual({ text, ...damaged(problem) });
        const [head, tail] = jsonOf({ ...written, note: "|" }).split("|");
        const utf8 = new TextEncoder();
        yield* fs.writeFile(file, Uint8Array.of(...utf8.encode(head), 0xff, ...utf8.encode(tail)));
        expect(yield* read).toStrictEqual(damaged("it is not UTF-8"));
      }).pipe(Effect.provide(platform)),
  );

  it.effect(
    "fails with NotRunning naming the file and the error code when daemon.json exists and cannot be read",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const home = yield* fs.makeTempDirectoryScoped();
        const file = `${home}/state/daemon.json`;
        yield* fs.makeDirectory(`${home}/state`);
        const read = outcomeOf(home);
        const unreadable = (code: string) => ({
          reason: { _tag: "UnreadableDaemonFile", file, code },
          message: `cannot reach the daemon: reading ${file} failed with ${code}`,
        });
        yield* fs.writeFileString(file, jsonOf(written), { mode: 0o000 });
        expect(yield* read).toStrictEqual(unreadable("EACCES"));
        yield* fs.remove(file);
        yield* fs.makeDirectory(file);
        expect(yield* read).toStrictEqual(unreadable("EISDIR"));
      }).pipe(Effect.provide(platform)),
  );
});
