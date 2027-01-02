import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as SqlClient from "effect/sql/SqlClient";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { s1, s1Stored } from "@usepico/conversation-ui/testing";
import { Drafts, Entries, Lines, UiPlugin } from "@usepico/ui/client";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import {
  type ConnectionSource,
  CopyStore,
  FrontEnd,
  loopback,
  notLoaded,
  type OpenRequest,
  PluginSource,
  Plugins,
  shownTabs,
} from "@usepico/ui-page/front-end";
import { deviceEntries } from "@usepico/ui-page/device-entries";
import { deviceDbAt, picoHome, startServer } from "@usepico/ui-page/testing";
import { retryNow } from "../../test/source.ts";

const notesText = "// acme/notes\n";
const notesSha256 = new Bun.CryptoHasher("sha256").update(notesText).digest("hex");

const notes = {
  default: UiPlugin.define(UiPlugin.api("acme/notes", {}), { features: Layer.empty, tabs: [] }),
};

// A pico/server that lists acme/notes, on the port and with the token it answers.
const servingNotes = Effect.gen(function* () {
  const { home, serverDir } = yield* picoHome;
  return yield* startServer(home, serverDir, []);
});

// A source that lists acme/notes while it is asked, and as the last list the device knows.
const listsNotes = (module: typeof notes) =>
  Layer.succeed(PluginSource, {
    now: Effect.succeed([
      {
        _tag: "Code" as const,
        plugin: "acme/notes",
        id: notesSha256,
        load: Effect.mapError(Effect.succeed(module), notLoaded("acme/notes")),
      },
    ]),
    last: Effect.succeed([]),
  });

// acme/notes, which hands the services of the front end it runs in to the test.
const seeing = () => {
  const seen: {
    entries?: Context.Service.Shape<typeof Entries>;
    drafts?: Context.Service.Shape<typeof Drafts>;
  } = {};
  const module = {
    default: UiPlugin.define(UiPlugin.api("acme/notes", {}), {
      features: Layer.effectDiscard(
        Effect.gen(function* () {
          seen.entries = yield* Entries;
          seen.drafts = yield* Drafts;
        }),
      ),
      tabs: [],
    }),
  };
  return { seen, module };
};

// A plugin whose features read the window's Lines, as the conversation and the composer do.
const readsLines = {
  default: UiPlugin.define(UiPlugin.api("acme/lines", {}), {
    features: Layer.effectDiscard(Lines.use(() => Effect.void)),
    tabs: [],
  }),
};

const listsLines = Layer.succeed(PluginSource, {
  now: Effect.succeed([
    {
      _tag: "Code" as const,
      plugin: "acme/lines",
      id: notesSha256,
      load: Effect.mapError(Effect.succeed(readsLines), notLoaded("acme/lines")),
    },
  ]),
  last: Effect.succeed([]),
});

const deviceStore = Layer.build(deviceDbAt());

const frontEnd = (
  source: ConnectionSource,
  keyPrefix: string,
  store: Effect.Success<typeof deviceStore>,
  module: typeof notes = notes,
  listed: Layer.Layer<PluginSource> = listsNotes(module),
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      FrontEnd({
        source,
        keyPrefix,
        plugins: listed,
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
      copies: Context.get(context, CopyStore),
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

describe("the front end a shell gives a source of connections", () => {
  it.effect(
    "connects to the one endpoint its source names and loads the plugins its source lists",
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
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "gives the plugins it loads the lines of the window",
    () =>
      Effect.gen(function* () {
        const { port, token } = yield* servingNotes;
        const { plugins } = yield* frontEnd(
          Effect.succeed(loopback({ port, token })),
          "lines/",
          yield* deviceStore,
          notes,
          listsLines,
        );
        expect(yield* plugins).toStrictEqual(["acme/lines Loaded"]);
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
    "keeps the copies of each key prefix apart on one device database",
    () =>
      Effect.gen(function* () {
        const { port, token } = yield* servingNotes;
        const store = yield* deviceStore;
        const connect = (prefix: string) =>
          frontEnd(Effect.succeed(loopback({ port, token })), prefix, store);
        const here = yield* connect("/a/");
        const again = yield* connect("/a/");
        const there = yield* connect("/b/");
        const put = (side: Effect.Success<ReturnType<typeof connect>>) =>
          Effect.flatMap(side.copies.of("acme/notes").begin, (began) =>
            side.copies
              .of("acme/notes")
              .put("/w/a.txt", "text", { meta: "m", data: Uint8Array.of(1), began }),
          );
        yield* put(here);
        expect((yield* again.copies.of("acme/notes").get("/w/a.txt", "text"))?.data).toStrictEqual(
          Uint8Array.of(1),
        );
        expect(yield* there.copies.of("acme/notes").get("/w/a.txt", "text")).toBeNull();
      }).pipe(Effect.scoped),
    30_000,
  );

  it.effect(
    "keeps the drafts and the sessions of each key prefix apart on one device database, as a phone with several picos does",
    () =>
      Effect.gen(function* () {
        const store = yield* deviceStore;
        const sql = Context.get(store, SqlClient.SqlClient);
        yield* deviceEntries("/a/").pipe(
          Effect.flatMap((table) => table.hold(s1, s1Stored)),
          Effect.provideService(SqlClient.SqlClient, sql),
        );
        const { port, token } = yield* servingNotes;
        const down = Effect.succeed(loopback({ port, token }));
        const connect = (prefix: string) => {
          const { seen, module } = seeing();
          return frontEnd(down, prefix, store, module).pipe(
            Effect.andThen(
              Effect.yieldNow.pipe(
                Effect.repeat({
                  until: () => seen.drafts !== undefined && seen.entries !== undefined,
                }),
                Effect.flatMap(() =>
                  seen.drafts !== undefined && seen.entries !== undefined
                    ? Effect.succeed({ drafts: seen.drafts, entries: seen.entries })
                    : Effect.die("the plugin did not start"),
                ),
              ),
            ),
          );
        };
        const a = yield* connect("/a/");
        const b = yield* connect("/b/");
        // A reader that has nothing to show is told by waiting, so it is given a few hundred turns.
        const held = (side: typeof a) =>
          Effect.raceFirst(
            Stream.runHead(side.entries.of(s1)).pipe(Effect.option, Effect.map(Option.flatten)),
            Effect.as(
              Effect.forEach(Array.from({ length: 300 }), () => Effect.yieldNow),
              Option.none(),
            ),
          );
        expect(yield* held(a)).toStrictEqual(Option.some(s1Stored));
        expect(yield* held(b)).toStrictEqual(Option.none());
        yield* a.drafts.update(s1, (draft) => ({ ...draft, text: "half a sentence" }));
        yield* sql`SELECT id FROM device_drafts WHERE pico = '/a/'`.pipe(
          Effect.tap(() => Effect.yieldNow),
          Effect.repeat({ until: (rows) => rows.length > 0 }),
          Effect.orDie,
        );
        const again = yield* connect("/a/");
        const later = yield* connect("/b/");
        const drafted = (side: typeof a) => Effect.map(side.drafts.of(s1), ({ text }) => text);
        expect(yield* drafted(a)).toBe("half a sentence");
        expect(yield* drafted(again)).toBe("half a sentence");
        expect(yield* drafted(b)).toBe("");
        expect(yield* drafted(later)).toBe("");
      }).pipe(Effect.scoped),
    30_000,
  );
});
