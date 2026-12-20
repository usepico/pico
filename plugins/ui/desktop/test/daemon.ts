// Runs pico/server on a real kernel in a temporary pico home, and the main process's routes on a
// loopback HTTP server, so the front-end service connects the way it does in the window.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Scope from "effect/Scope";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import server from "@usepico/server";
import { respond } from "@usepico/ui-desktop/routes";

type Launch = Parameters<typeof respond>[1]["launch"];

export const picoHome = Effect.gen(function* () {
  const home = yield* tempDir;
  const serverDir = `${home}/data/@usepico/server`;
  const fs = yield* FileSystem.FileSystem;
  yield* fs.makeDirectory(serverDir, { recursive: true });
  return { home, serverDir };
}).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// Starts pico/server with its data in serverDir; closing the returned scope stops it the way pico
// stop does, which removes server.json.
export const startServer = (home: string, serverDir: string) =>
  Effect.gen(function* () {
    const scope = yield* Scope.make();
    yield* Layer.buildWithScope(
      Kernel.layer({
        plugins: [
          {
            definition: server,
            settings: {},
            paths: { data: serverDir, user: `${home}/user`, homedir: `${home}/user` },
          },
        ],
      }),
      scope,
    );
    return { stop: Scope.close(scope, Exit.void) };
  });

// The main process's routes at an http origin, as the window sees them at app://pico.
export const serveRoutes = (launch: Launch) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request) => respond(request, { pageDir: "/nonexistent", launch }),
        }),
      ),
      (routes) => Effect.promise(() => routes.stop(true)),
    ),
    (routes) => `http://127.0.0.1:${routes.port}`,
  );

export const writeFile = (path: string, text: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.writeFileString(path, text)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const chmod = (path: string, mode: number) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
