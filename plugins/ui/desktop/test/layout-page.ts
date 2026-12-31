// The window's page with hooks for a test: it counts each build of a plugin's layer and records
// how many todo lists the window still shows when one closes, it lets the test read and write the
// stored layout of the window's home and list the sessions the device database holds, query it, or write
// it halfway, it gives the functions of effect the window runs on, and it lets the test make every later
// write of the window's own take longer, or never end.
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Predicate from "effect/Predicate";
import * as SqlClient from "effect/sql/SqlClient";
import * as Html from "effect/ui/html/Html";
import { FirstOpen, type UiHook, UiPlugin } from "@usepico/ui/client";
import { importBeside, launchIn } from "@usepico/ui-desktop/front-end";
import { launchWindow } from "@usepico/ui-desktop/window";
import { deviceDb } from "@usepico/ui-page/browser";
import { homeKeys } from "@usepico/ui-page/launch";

interface Layers {
  readonly builds: number;
  readonly todoListsAtClose: ReadonlyArray<number>;
}

export interface Hooks {
  readonly layers: Layers;
  readonly storedLayout: () => Promise<string | undefined>;
  readonly setStoredLayout: (value: string) => Promise<void>;
  // Each session the device database holds, of any home, with the number of its entries.
  readonly storedSessions: () => Promise<ReadonlyArray<string>>;
  // The rows an SQL query of the device database gives.
  readonly query: (sql: string) => Promise<ReadonlyArray<Readonly<Record<string, unknown>>>>;
  // Runs the SQL in a transaction that never ends, as one the page leaves half written.
  readonly leaveOpen: (sql: string) => Promise<void>;
  readonly delayWrites: (millis: number | "forever") => void;
  readonly effect: Readonly<Record<string, unknown>>;
}

const layers = { builds: 0, todoListsAtClose: new Array<number>() };

let delay: number | "forever" = 0;

// Whether the window starts as it did before presets, on one blank Space, which test/pico.ts sets for the
// tests that need an empty first Panel.
const blankFirstOpen = false;

// The handlers of a plugin with one more, whether it gives them as a list or as a stream of lists.
const withHandler = (hooks: UiPlugin.AnyDefined["hooks"], handler: UiHook.Handler) =>
  Stream.isStream(hooks) ? Stream.map(hooks, (list) => [...list, handler]) : [...hooks, handler];

// The module with a handler of pico/ui/first-open that names no preset, as a user's plugin has.
const blanked = (exports: unknown) =>
  blankFirstOpen && Predicate.hasProperty(exports, "default") && UiPlugin.isDefined(exports.default)
    ? {
        ...exports,
        default: {
          ...exports.default,
          hooks: withHandler(
            exports.default.hooks,
            FirstOpen.on("final", () => null),
          ),
        },
      }
    : exports;

const counted = (exports: unknown) =>
  Predicate.hasProperty(exports, "default") && UiPlugin.isDefined(exports.default)
    ? {
        ...exports,
        default: {
          ...exports.default,
          // Built after the plugin's own layer, so it is the first to close.
          features: Layer.effectDiscard(
            Effect.acquireRelease(
              Effect.sync(() => {
                layers.builds += 1;
              }),
              () =>
                Effect.sync(() => {
                  layers.todoListsAtClose.push(
                    document.querySelectorAll('section[aria-label="Todos"]').length,
                  );
                }),
            ),
          ).pipe(Layer.provideMerge(exports.default.features)),
        },
      }
    : exports;

launchWindow({
  importEntry: (entry) => Effect.map(importBeside(entry), (exports) => counted(blanked(exports))),
  store: Layer.effect(
    KeyValueStore.KeyValueStore,
    Effect.gen(function* () {
      const store = yield* KeyValueStore.KeyValueStore;
      const sql = yield* SqlClient.SqlClient;
      const layoutKey = `${homeKeys(launchIn(location.search))}pico/ui/layout`;
      const services = yield* Effect.context();
      const hooks: Hooks = {
        layers,
        storedLayout: () => Effect.runPromiseWith(services)(store.get(layoutKey)),
        setStoredLayout: (value) => Effect.runPromiseWith(services)(store.set(layoutKey, value)),
        storedSessions: () =>
          Effect.runPromiseWith(services)(
            Effect.map(
              sql<{ readonly held: string }>`
                SELECT session || ' ' || (SELECT count(*) FROM device_entries WHERE held = id) AS held
                FROM device_sessions ORDER BY session
              `,
              (rows) => rows.map(({ held }) => held),
            ),
          ),
        query: (text) => Effect.runPromiseWith(services)(sql.unsafe<Record<string, unknown>>(text)),
        leaveOpen: (text) =>
          new Promise((resolve) => {
            Effect.runForkWith(services)(
              sql.withTransaction(
                Effect.andThen(
                  Effect.tap(sql.unsafe(text), () => Effect.sync(resolve)),
                  Effect.never,
                ),
              ),
            );
          }),
        delayWrites: (millis) => {
          delay = millis;
        },
        effect: { succeed: Effect.succeed, component: Html.component },
      };
      Object.assign(globalThis, { hooks });
      return KeyValueStore.KeyValueStore.of({
        ...store,
        set: (key, value) =>
          delay === "forever"
            ? Effect.never
            : Effect.delay(store.set(key, value), `${delay} millis`),
      });
    }),
  ).pipe(Layer.provideMerge(deviceDb)),
});
