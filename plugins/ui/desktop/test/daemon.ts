// Runs pico/server on a real kernel in a temporary pico home, and the main process's routes on a
// loopback HTTP server, so the front-end service connects the way it does in the window.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as TestClock from "effect/testing/TestClock";
import * as Kernel from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import server from "@usepico/server";
import { Endpoint } from "@usepico/server/protocol";
import { respond } from "@usepico/ui-desktop/routes";

type Launch = Parameters<typeof respond>[1]["launch"];

// Moves the test clock on a second at a time, letting other fibers and sockets run in between, until
// take ends.
export const advancing = <A, E, R>(take: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    take,
    TestClock.adjust("1 second").pipe(Effect.andThen(Effect.yieldNow), Effect.forever),
  );

// Ends the window's one-second wait before it tries pico/server again, and moves the test clock no
// further: the connection's answer and liveness timeouts run on it too, and they fire if it moves
// on while a real socket opens.
export const retryNow = TestClock.testClockWith((clock) =>
  Effect.yieldNow.pipe(
    Effect.repeat({
      until: () => {
        const { timestamp, sleeps } = clock.stateUnsafe();
        return sleeps.some(([due]) => due === timestamp + 1_000);
      },
    }),
    Effect.andThen(clock.adjust("1 second")),
  ),
);

export const picoHomeAt = (home: string) =>
  Effect.gen(function* () {
    const serverDir = `${home}/data/@usepico/server`;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(serverDir, { recursive: true });
    return { home, serverDir };
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

export const picoHome = Effect.flatMap(tempDir, picoHomeAt);

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

type Definition = Parameters<typeof Kernel.layer>[0]["plugins"][number]["definition"];

// A plugin to run beside pico/server, with its data in the home under its package name.
export interface Beside {
  readonly name: string;
  readonly definition: Definition;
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
          ...plugins.map(({ name, definition }) => ({
            definition,
            settings: {},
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

// A TCP proxy to port that, once frozen, passes no more bytes either way and keeps every connection
// open, the way a stopped process holds its sockets.
export const freezableProxy = (port: number) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() => {
        const state = { frozen: false };
        const accepted = Promise.withResolvers<void>();
        const proxy = Bun.listen<{ upstream: Promise<Bun.Socket> }>({
          hostname: "127.0.0.1",
          port: 0,
          socket: {
            open(client) {
              accepted.resolve();
              client.data = {
                upstream: Bun.connect({
                  hostname: "127.0.0.1",
                  port,
                  socket: {
                    data: (_, bytes) => {
                      if (!state.frozen) client.write(bytes);
                    },
                    close: () => {
                      client.end();
                    },
                  },
                }),
              };
            },
            data(client, bytes) {
              if (!state.frozen)
                void client.data.upstream.then((upstream) => upstream.write(bytes));
            },
            close(client) {
              void client.data.upstream.then((upstream) => upstream.end());
            },
          },
        });
        return { proxy, state, accepted: accepted.promise };
      }),
      ({ proxy }) => Effect.sync(() => proxy.stop(true)),
    ),
    ({ proxy, state, accepted }) => ({
      port: proxy.port,
      accepted: Effect.promise(() => accepted),
      freeze: Effect.sync(() => {
        state.frozen = true;
      }),
    }),
  );

// Holds port on loopback so that a pico/server starting meanwhile has to pick another.
export const occupy = (port: number) =>
  Effect.acquireRelease(
    Effect.sync(() => Bun.listen({ hostname: "127.0.0.1", port, socket: { data: () => {} } })),
    (listener) => Effect.sync(() => listener.stop(true)),
  );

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

export const chmod = (path: string, mode: number) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.chmod(path, mode)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

export const remove = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );
