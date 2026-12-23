import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Queue from "effect/Queue";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Stream from "effect/Stream";
import { naming } from "@acme/naming";
import { ui } from "@usepico/ui";
import { UiPlugin } from "@usepico/ui/client";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import {
  type ConnectionSource,
  FrontEnd,
  loopback,
  type OpenRequest,
  Plugins,
} from "@usepico/ui-page/front-end";
import { picoHome, startServer, writeFile } from "@usepico/ui-page/testing";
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

const deviceStore = Layer.build(KeyValueStore.layerMemory);

const frontEnd = (
  source: ConnectionSource,
  keyPrefix: string,
  store: Context.Context<KeyValueStore.KeyValueStore>,
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      FrontEnd({
        source,
        keyPrefix,
        importBundle: (text) =>
          text === notesText ? Effect.succeed(notes) : Effect.fail(`no module ${text}`),
        requests: yield* Queue.unbounded<OpenRequest>(),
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
