// Runs pico/server on a real kernel in a temporary pico home, so a front end connects to it the way a
// shell's does.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import server from "@usepico/server";
import { Endpoint } from "@usepico/server/protocol";

export { deviceDbAt } from "./database.ts";

export const picoHomeAt = (home: string) =>
  Effect.gen(function* () {
    const serverDir = `${home}/data/@usepico/server`;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(serverDir, { recursive: true });
    return { home, serverDir };
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const picoHome = Effect.flatMap(tempDir, picoHomeAt);

type Definition = Parameters<typeof Kernel.layer>[0]["plugins"][number]["definition"];

// A plugin to run beside pico/server, with its data in the home under its package name.
export interface Beside {
  readonly name: string;
  readonly definition: Definition;
  readonly settings?: object;
}

// Starts pico/server with its data in serverDir, beside plugins, and returns the port in its
// server.json; stop, or the end of the caller's scope, stops it the way pico stop does, which
// removes server.json.
export const startServer = (home: string, serverDir: string, plugins: ReadonlyArray<Beside> = []) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    const stop = Scope.close(scope, Exit.void);
    yield* Effect.addFinalizer(() => stop);
    const user = { user: `${home}/user`, homedir: `${home}/user` };
    yield* Layer.buildWithScope(
      Kernel.layer({
        plugins: [
          { definition: server, settings: {}, paths: { data: serverDir, ...user } },
          ...plugins.map(({ name, definition, settings = {} }) => ({
            definition,
            settings,
            paths: { data: `${home}/data/${name}`, ...user },
          })),
        ],
      }),
      scope,
    );
    const endpoint = yield* readFile(`${serverDir}/server.json`).pipe(
      Effect.flatMap(Schema.decodeUnknownEffect(EndpointJson)),
      Effect.orDie,
    );
    return { ...endpoint, stop };
  });

export const readFile = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFileString(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const EndpointJson = Schema.fromJsonString(Endpoint);

export const makeDirectory = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.makeDirectory(path, { recursive: true })).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const writeFile = (path: string, text: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
