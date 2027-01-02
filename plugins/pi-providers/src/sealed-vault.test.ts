import { describe, expect, it } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Schema from "effect/Schema";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { authFile, copilotKey } from "../test/models.ts";

const script = new URL("../test/sealed-vault.ts", import.meta.url).pathname;

describe("a login omp sealed with the key in the system keychain", () => {
  it.effect(
    "ends as a refusal, and the process never reads or writes the keychain",
    () =>
      Effect.gen(function* () {
        const fs = yield* FileSystem.FileSystem;
        const logins = yield* fs.makeTempDirectoryScoped();
        const data = yield* fs.makeTempDirectoryScoped();
        const file = yield* authFile(logins, { "github-copilot": copilotKey });
        yield* Effect.sync(() => {
          const db = new Database(file);
          db.run(
            "UPDATE auth_credentials SET data = 'c2VhbGVkLWJ5LW9tcA==', salt = 'c2FsdC0wMTIz' WHERE provider = 'github-copilot'",
          );
          db.close();
        });
        // pi-ai switches its vault off under NODE_ENV or BUN_ENV set to test, which the test runner sets.
        const env = Object.fromEntries(
          Object.entries(Bun.env).filter(
            ([name]) => !["NODE_ENV", "BUN_ENV", "PI_TEST_RUNTIME"].includes(name),
          ),
        );
        const child = Bun.spawn([process.execPath, script], {
          cwd: data,
          stdout: "pipe",
          stderr: "pipe",
          env: {
            ...env,
            BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
            PICO_TEST_AUTH_FILE: file,
            PICO_TEST_DATA_DIR: data,
          },
        });
        const [out, err, code] = yield* Effect.promise(() =>
          Promise.all([
            new Response(child.stdout).text(),
            new Response(child.stderr).text(),
            child.exited,
          ]),
        );
        expect({ code, err }).toEqual({ code: 0, err: "" });
        const printed = yield* Schema.decodeEffect(Schema.fromJsonString(Schema.Unknown))(
          out.trim().split("\n").at(-1) ?? "",
        );
        expect(printed).toMatchObject({
          reply: {
            _tag: "Error",
            error: {
              _tag: "Rejected",
              message: `the github-copilot login in ${file} is sealed with omp's key in the system keychain, which pico does not read; pico cannot use a sealed omp login until it has a login of its own`,
            },
          },
          calls: [],
        });
        expect(printed).toHaveProperty(
          "readyProviders",
          expect.not.arrayContaining(["github-copilot"]),
        );
      }).pipe(Effect.provide(BunFileSystem.layer), Effect.scoped),
    60_000,
  );
});
