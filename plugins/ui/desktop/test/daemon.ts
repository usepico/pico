// The main process's routes on a loopback HTTP server, so the front-end service finds pico/server the way
// it does in the window, and stand-ins for a pico/server that is stopped or gone.
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as TestClock from "effect/testing/TestClock";
import type { fromServerJson } from "@usepico/ui-desktop/front-end";
import { respond } from "@usepico/ui-desktop/routes";

type Launch = Parameters<typeof fromServerJson>[0];

// Moves the test clock on a second at a time, letting other fibers and sockets run in between, until
// take ends.
export const advancing = <A, E, R>(take: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    take,
    TestClock.adjust("1 second").pipe(Effect.andThen(Effect.yieldNow), Effect.forever),
  );

export const exists = (path: string) =>
  Effect.flatMap(FileSystem.FileSystem, (fs) => fs.exists(path)).pipe(
    Effect.provide(BunFileSystem.layer),
    Effect.orDie,
  );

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
export const serveRoutes = (launch: Launch, asked: (path: string) => void = () => {}) =>
  Effect.map(
    Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request) => {
            asked(new URL(request.url).pathname);
            return respond(
              request,
              launch._tag === "NoHome"
                ? launch
                : {
                    _tag: "Home",
                    dir: launch.serverDir.replace(/\/data\/@usepico\/server$/u, ""),
                    isDefault: false,
                  },
            );
          },
        }),
      ),
      (routes) => Effect.promise(() => routes.stop(true)),
    ),
    (routes) => `http://127.0.0.1:${routes.port}`,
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
