import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { ui } from "@usepico/ui";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import type { OpenRequest } from "@usepico/ui-page/front-end";
import { makeDirectory, picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import { FrontEnd, type ReadHomeFile } from "@usepico/ui-mobile/front-end";
import { mirrorHome } from "@usepico/ui-mobile/home-mirror";
import { StackStore } from "@usepico/ui-mobile/stack-store";

// The home file as ShellPlugin.swift reads it.
const reading = (file: string): ReadHomeFile =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return (yield* fs.exists(file)) ? yield* fs.readFileString(file) : undefined;
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const mirrored = (serverDir: string, file: string) =>
  Effect.promise(() => mirrorHome(serverDir, file));

// Moves the test clock on a second at a time, letting other fibers and sockets run in between, until
// take ends.
const advancing = <A, E, R>(take: Effect.Effect<A, E, R>) =>
  Effect.raceFirst(
    take,
    TestClock.adjust("1 second").pipe(Effect.andThen(Effect.yieldNow), Effect.forever),
  );

const deviceStore = Layer.build(KeyValueStore.layerMemory);

// The app's front end, launched with that home file over a device store, and its connection states.
const launched = (file: string, store: Context.Context<KeyValueStore.KeyValueStore>) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      FrontEnd({
        readHomeFile: reading(file),
        store: Layer.succeedContext(store),
        importBundle: () => Effect.fail("this test imports no bundle"),
        requests: yield* Queue.unbounded<OpenRequest>(),
      }),
    );
    const states = yield* Queue.unbounded<ConnectionState>();
    yield* Context.get(
      context,
      ConnectionStatus,
    )({}).pipe(
      Stream.runForEach((state) => Queue.offer(states, state)),
      Effect.provideContext(context),
      Effect.forkScoped,
    );
    const until = (check: (state: ConnectionState) => boolean) =>
      advancing(Queue.take(states).pipe(Effect.repeat({ until: check })));
    return { until, stack: Context.get(context, StackStore) };
  });

const isConnected = (state: ConnectionState) => state._tag === "Connected";
const isDisconnected = (state: ConnectionState) => state._tag === "Disconnected";

const plugins = [{ name: "@usepico/ui", definition: ui }];

describe("the phone app and the pico of its home", () => {
  it.effect(
    "connects to the pico the home file names, says why once that pico is gone, and finds the next one on its own port",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/pico-home.json`;
        const first = yield* startServer(home, serverDir, plugins);
        yield* mirrored(serverDir, file);
        const app = yield* launched(file, yield* deviceStore);
        expect(yield* app.until(isConnected)).toStrictEqual({
          _tag: "Connected",
          port: first.port,
        });
        yield* first.stop;
        yield* mirrored(serverDir, file);
        expect(
          yield* app.until((state) => isDisconnected(state) && state.reason.includes("running")),
        ).toStrictEqual({
          _tag: "Disconnected",
          reason: `pico/server is not running: ${serverDir}/server.json does not exist`,
        });

        const occupied = yield* Effect.acquireRelease(
          Effect.sync(() =>
            Bun.listen({ hostname: "127.0.0.1", port: first.port, socket: { data: () => {} } }),
          ),
          (listener) => Effect.sync(() => listener.stop(true)),
        );
        const second = yield* startServer(home, serverDir, plugins);
        expect(second.port).not.toBe(occupied.port);
        yield* mirrored(serverDir, file);
        expect(yield* app.until(isConnected)).toStrictEqual({
          _tag: "Connected",
          port: second.port,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says why it has no pico when it has no home file, a damaged one, or one whose server.json could not be read",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const reasonWith = (file: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const app = yield* launched(file, yield* deviceStore);
              const state = yield* app.until(isDisconnected);
              return state._tag === "Disconnected" ? state.reason : "";
            }),
          );
        expect(yield* reasonWith(`${home}/none.json`)).toBe(
          "could not find a home: run bun run mobile -- --home <dir> on the Mac",
        );
        yield* writeFile(`${home}/damaged.json`, "{");
        expect(yield* reasonWith(`${home}/damaged.json`)).toMatch(/^the home file is damaged: /u);
        yield* makeDirectory(`${serverDir}/server.json`);
        yield* mirrored(serverDir, `${home}/unreadable.json`);
        expect(yield* reasonWith(`${home}/unreadable.json`)).toBe(
          `cannot reach pico/server: reading ${serverDir}/server.json failed with EISDIR`,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the pages of two homes apart, also while their picos are stopped, and follows no home but the one it was launched for",
    () =>
      Effect.gen(function* () {
        const a = yield* picoHome;
        const b = yield* picoHome;
        const file = `${a.home}/pico-home.json`;
        const store = yield* deviceStore;
        const tabs = [{ feature: "acme/todo/list", props: {} }];
        const loaded = (serverDir: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* mirrored(serverDir, file);
              return yield* (yield* launched(file, store)).stack.load;
            }),
          );
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* mirrored(a.serverDir, file);
            const app = yield* launched(file, store);
            app.stack.save(tabs);
            yield* app.stack.load.pipe(
              Effect.tap(() => Effect.yieldNow),
              Effect.repeat({ until: (held) => held.length > 0, times: 1_000 }),
            );
            yield* startServer(b.home, b.serverDir, plugins);
            yield* mirrored(b.serverDir, file);
            expect(
              yield* app.until(
                (state) =>
                  isConnected(state) || (isDisconnected(state) && state.reason.includes(b.home)),
              ),
            ).toStrictEqual({
              _tag: "Disconnected",
              reason: `pico now runs from ${b.serverDir}: close the app and open it again`,
            });
          }),
        );
        expect(yield* loaded(b.serverDir)).toStrictEqual([]);
        expect(yield* loaded(a.serverDir)).toStrictEqual(tabs);
      }).pipe(Effect.scoped),
  );
});
