import { describe, expect, it } from "@effect/vitest";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionId } from "@usepico/transcript/api";
import { daemonPlugin } from "@usepico/daemon/plugin";
import { Drafts, UiPlugin } from "@usepico/ui/client";
import { makeDirectory, picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import { mirrorHome } from "@usepico/ui-mobile/home-mirror";
import { deviceStore, isConnected, isDisconnected, launched } from "../../../test/launched.ts";
import { phoneShell } from "../../../test/shell.ts";

// The home file as ShellPlugin.swift reads it.
const reading = (file: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    return yield* fs.readFileString(file).pipe(
      Effect.catchIf(
        (error) => error.reason._tag === "NotFound",
        () => Effect.undefined,
      ),
    );
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const mirrored = (serverDir: string, file: string) =>
  Effect.promise(() => mirrorHome(serverDir, file));

const onFile = (file: string, store: Effect.Success<typeof deviceStore>, todoModule?: unknown) =>
  Effect.flatMap(phoneShell(reading(file)), ({ shell }) => launched(shell, store, todoModule));

// pico/daemon of a pico whose one plugin is acme/todo.
const plugins = [
  {
    name: "@usepico/daemon",
    definition: daemonPlugin(
      "/nowhere",
      Effect.never,
      Effect.succeed({
        page: "aaaaaaaaaaaa",
        plugins: [{ package: "@acme/todo", name: "acme/todo", status: { _tag: "On" as const } }],
        restricted: null,
      }),
      Effect.never,
      Effect.void,
    ),
  },
];

describe("the phone app and the pico of its home", () => {
  it.effect(
    "connects to the pico the home file names, says why once that pico is gone, and finds the next one on its own port",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/pico-home.json`;
        const first = yield* startServer(home, serverDir, plugins);
        yield* mirrored(serverDir, file);
        const app = yield* onFile(file, yield* deviceStore);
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
    "says why it has no pico when its home file is damaged, names a server.json that could not be read, or went away with bun run mobile",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const reasonWith = (file: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              const app = yield* onFile(file, yield* deviceStore);
              const state = yield* app.until(isDisconnected);
              return state._tag === "Disconnected" ? state.reason : "";
            }),
          );
        yield* writeFile(`${home}/damaged.json`, "{");
        expect(yield* reasonWith(`${home}/damaged.json`)).toMatch(/^the home file is damaged: /u);
        yield* makeDirectory(`${serverDir}/server.json`);
        yield* mirrored(serverDir, `${home}/unreadable.json`);
        expect(yield* reasonWith(`${home}/unreadable.json`)).toBe(
          `cannot reach pico/server: reading ${serverDir}/server.json failed with EISDIR`,
        );
        const app = yield* onFile(`${home}/unreadable.json`, yield* deviceStore);
        yield* app.until(isDisconnected);
        yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
          fs.remove(`${home}/unreadable.json`),
        ).pipe(Effect.provide(BunFileSystem.layer));
        expect(
          yield* app.until((state) => isDisconnected(state) && state.reason.includes("stopped")),
        ).toStrictEqual({
          _tag: "Disconnected",
          reason: "bun run mobile has stopped: start it again, or close the app and open it again",
        });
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
        const tabs = [{ id: "page-1", tab: { feature: "acme/todo/list", props: {} } }];
        const loaded = (serverDir: string) =>
          Effect.scoped(
            Effect.gen(function* () {
              yield* mirrored(serverDir, file);
              return (yield* (yield* onFile(file, store)).stack.load).pages;
            }),
          );
        yield* Effect.scoped(
          Effect.gen(function* () {
            yield* mirrored(a.serverDir, file);
            const app = yield* onFile(file, store);
            app.stack.save(tabs);
            yield* app.stack.load.pipe(
              Effect.tap(() => Effect.yieldNow),
              Effect.repeat({ until: (held) => held.pages.length > 0, times: 1_000 }),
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

  it.effect(
    "ends the wait for its stack once the latest one saved is written, so that a page can go",
    () =>
      Effect.gen(function* () {
        const { home, serverDir } = yield* picoHome;
        const file = `${home}/pico-home.json`;
        yield* startServer(home, serverDir, plugins);
        yield* mirrored(serverDir, file);
        const app = yield* onFile(file, yield* deviceStore);
        const tabs = [{ id: "page-1", tab: { feature: "acme/todo/list", props: {} } }];
        yield* app.stack.written;
        app.stack.save([]);
        app.stack.save(tabs);
        yield* app.stack.written;
        expect((yield* app.stack.load).pages).toStrictEqual(tabs);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the places of its pages in the device database, once they are written", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const file = `${home}/pico-home.json`;
      yield* startServer(home, serverDir, plugins);
      yield* mirrored(serverDir, file);
      const store = yield* deviceStore;
      const app = yield* onFile(file, store);
      const tab = app.places.of("page-1", "acme/todo/item {}");
      yield* tab.keep({ top: 900 });
      expect(yield* tab.last).toStrictEqual({ top: 900 });
      yield* app.places.written;
      const rows = yield* Context.get(store, SqlClient.SqlClient)<{ readonly tab: string }>`
        SELECT tab FROM device_tab_places`;
      expect(rows.map((row) => row.tab)).toStrictEqual(["page-1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the drafts of its plugins over a reload of its page", () =>
    Effect.gen(function* () {
      const { home, serverDir } = yield* picoHome;
      const file = `${home}/pico-home.json`;
      yield* startServer(home, serverDir, plugins);
      yield* mirrored(serverDir, file);
      const store = yield* deviceStore;
      const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
      // One page of the app, whose plugin adds to the session's draft and answers what it then holds.
      const page = (more: string) =>
        Effect.gen(function* () {
          const typed = yield* Deferred.make<string>();
          const typing = Layer.effectDiscard(
            Drafts.use((drafts) =>
              Effect.flatMap(
                drafts.update(session, (draft) => ({ ...draft, text: `${draft.text}${more}` })),
                ({ text }) => Deferred.succeed(typed, text),
              ),
            ),
          );
          const app = yield* onFile(file, store, {
            default: UiPlugin.define(UiPlugin.api("acme/todo", {}), { features: typing }),
          });
          yield* app.until(isConnected);
          const text = yield* Deferred.await(typed);
          yield* Effect.yieldNow.pipe(Effect.repeat({ times: 1_000 }));
          return text;
        }).pipe(Effect.scoped);
      expect([yield* page("hello"), yield* page(" you")]).toStrictEqual(["hello", "hello you"]);
    }).pipe(Effect.scoped),
  );
});
