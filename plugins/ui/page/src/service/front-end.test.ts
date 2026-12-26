import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { naming } from "@acme/naming";
import { ui } from "@usepico/ui";
import { UiPlugin } from "@usepico/ui/client";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import {
  bundlesThrough,
  type ConnectionSource,
  FrontEnd,
  loopback,
  type OpenRequest,
  Plugins,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { deviceDbAt, picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
import { retryNow } from "../../test/source.ts";

const notesText = "// acme/notes\n";
const notesSha256 = new Bun.CryptoHasher("sha256").update(notesText).digest("hex");

const notes = {
  default: UiPlugin.define(UiPlugin.api("acme/notes", {}), { features: Layer.empty, tabs: [] }),
};

// A pico/server that lists acme/notes, on the port and with the token it answers.
const servingNotes = Effect.gen(function* () {
  const { home, serverDir } = yield* picoHome;
  yield* writeFile(`${home}/notes.js`, notesText);
  return yield* startServer(home, serverDir, [
    { name: "@usepico/ui", definition: ui },
    naming("notes", `${home}/notes.js`),
  ]);
});

const deviceStore = Layer.build(deviceDbAt());

const frontEnd = (
  source: ConnectionSource,
  keyPrefix: string,
  store: Effect.Success<typeof deviceStore>,
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      FrontEnd({
        source,
        keyPrefix,
        plugins: bundlesThrough(
          (text) => (text === notesText ? Effect.succeed(notes) : Effect.fail(`no module ${text}`)),
          keyPrefix,
        ),
        requests: yield* Queue.unbounded<OpenRequest>(),
        tabs: yield* shownTabs,
      }).pipe(Layer.provide(Layer.succeedContext(store))),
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
    return {
      next: Queue.take(states),
      plugins: Context.get(context, Plugins).plugins.pipe(
        Stream.runHead,
        Effect.map(Option.getOrThrow),
        Effect.map((plugins) => plugins.map(({ _tag, plugin }) => `${plugin} ${_tag}`)),
      ),
    };
  });

// A port that takes a connection and never answers it, as a stopped pico/server's does.
const silentPort = Effect.gen(function* () {
  const opened = Promise.withResolvers<void>();
  const closed = Promise.withResolvers<void>();
  const listener = yield* Effect.acquireRelease(
    Effect.sync(() =>
      Bun.listen({
        hostname: "127.0.0.1",
        port: 0,
        socket: { open: () => opened.resolve(), data: () => {}, close: () => closed.resolve() },
      }),
    ),
    (listening) => Effect.sync(() => listening.stop(true)),
  );
  return {
    port: listener.port,
    opened: Effect.promise(() => opened.promise),
    closed: Effect.promise(() => closed.promise),
  };
});

const unreachable: ConnectionSource = Effect.fail({ message: "pico is out of reach" });

describe("the front end a shell gives a source of connections", () => {
  it.effect(
    "connects to the one endpoint its source names and loads the plugins pico/server lists there, keeping them under its key prefix",
    () =>
      Effect.gen(function* () {
        const { port, token } = yield* servingNotes;
        const store = yield* deviceStore;
        const { next, plugins } = yield* frontEnd(
          Effect.succeed(loopback({ port, token })),
          "any prefix/",
          store,
        );
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        expect(yield* next).toStrictEqual({ _tag: "Connected", port });
        expect(yield* plugins).toStrictEqual(["acme/notes Loaded"]);
        expect(
          yield* Context.get(store, KeyValueStore.KeyValueStore).get(
            `any prefix/bundle/${notesSha256}`,
          ),
        ).toBe(notesText);
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "is Disconnected with its source's reason while the source has no pico, and Connected once the source names one, by itself",
    () =>
      Effect.gen(function* () {
        const { port, token } = yield* servingNotes;
        let source: ConnectionSource = Effect.fail({ message: "pico is not running: it was quit" });
        const { next } = yield* frontEnd(
          Effect.suspend(() => source),
          "a/",
          yield* deviceStore,
        );
        expect(yield* next).toStrictEqual({
          _tag: "Disconnected",
          reason: "pico is not running: it was quit",
        });
        source = Effect.succeed(loopback({ port, token }));
        yield* retryNow;
        expect(yield* next).toStrictEqual({ _tag: "Connected", port });
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect("is Connected on no port to a pico its source reaches another way", () =>
    Effect.gen(function* () {
      const { open } = loopback(yield* servingNotes);
      const { next } = yield* frontEnd(
        Effect.succeed({ id: "over a relay", open }),
        "a/",
        yield* deviceStore,
      );
      expect(yield* next).toStrictEqual({ _tag: "Connecting" });
      const connected: ConnectionState = { _tag: "Connected", port: undefined };
      expect(yield* next).toStrictEqual(connected);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "closes the websocket it is still opening to a pico that never answers, and connects to the one its source names next",
    () =>
      Effect.gen(function* () {
        const { port, token } = yield* servingNotes;
        const silent = yield* silentPort;
        let source: ConnectionSource = Effect.succeed(loopback({ port: silent.port, token }));
        const { next } = yield* frontEnd(
          Effect.suspend(() => source),
          "a/",
          yield* deviceStore,
        );
        expect(yield* next).toStrictEqual({ _tag: "Connecting" });
        yield* silent.opened;
        source = Effect.succeed(loopback({ port, token }));
        yield* TestClock.adjust("1 second");
        expect(yield* next).toStrictEqual({ _tag: "Connected", port });
        yield* silent.closed;
      }).pipe(Effect.scoped),
    5_000,
  );

  it.effect(
    "shows, started with pico out of reach, the plugins stored under its own key prefix and none stored under another",
    () =>
      Effect.gen(function* () {
        const store = yield* deviceStore;
        yield* Effect.gen(function* () {
          const { port, token } = yield* servingNotes;
          const { plugins } = yield* frontEnd(
            Effect.succeed(loopback({ port, token })),
            "a/",
            store,
          );
          expect(yield* plugins).toStrictEqual(["acme/notes Loaded"]);
        }).pipe(Effect.scoped);

        const b = yield* frontEnd(unreachable, "b/", store);
        expect(yield* b.plugins).toStrictEqual([]);
        const a = yield* frontEnd(unreachable, "a/", store);
        expect(yield* a.plugins).toStrictEqual(["acme/notes Loaded"]);
      }).pipe(Effect.scoped),
    30_000,
  );
});
