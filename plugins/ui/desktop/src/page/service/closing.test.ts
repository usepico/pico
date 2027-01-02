// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import { Orientation } from "dockview";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionId } from "@usepico/transcript/api";
import { FrontEnd, LayoutStore, pageWritten, type Saved } from "@usepico/ui-desktop/front-end";
import { DraftStore, PlaceStore, shownTabs } from "@usepico/ui-page/front-end";
import { deviceDbAt, picoHome } from "@usepico/ui-page/testing";
import { serveRoutes } from "../../../test/daemon.ts";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");

const turns = Effect.promise(async () => {
  for (let turn = 0; turn < 50; turn += 1) await new Promise((resolve) => setImmediate(resolve));
});

// Asks what the main process asks before it closes the window, and gives whether the answer came.
const ask = Effect.sync(() => {
  const answer: unknown = Reflect.get(globalThis, pageWritten);
  if (typeof answer !== "function") throw new Error(`the page has no ${pageWritten}`);
  const asked = { answered: false };
  void Promise.resolve(answer()).then(() => {
    asked.answered = true;
  });
  return asked;
});

const saved = {
  current: "space-1",
  spaces: [
    {
      id: "space-1",
      title: "Space 1",
      dock: {
        grid: {
          root: { type: "branch", data: [] },
          width: 100,
          height: 100,
          orientation: Orientation.HORIZONTAL,
        },
        panels: {},
      },
      recent: [],
      blank: false,
      limits: {},
    },
  ],
} satisfies Saved;

const pageOver = (database: Context.Context<Layer.Success<ReturnType<typeof deviceDbAt>>>) =>
  Effect.gen(function* () {
    const { serverDir } = yield* picoHome;
    const launch = { _tag: "Home", serverDir } as const;
    const scope = yield* Scope.fork(yield* Effect.scope);
    const context = yield* Layer.buildWithScope(
      FrontEnd({
        launch,
        origin: yield* serveRoutes(launch),
        store: Layer.succeedContext(database),
        content: { id: "aaaaaaaaaaaa", plugins: [] },
        importEntry: () => Effect.never,
        reload: () => {},
        requests: yield* Queue.unbounded(),
        tabs: yield* shownTabs,
      }),
      scope,
    );
    return {
      scope,
      drafts: Context.get(context, DraftStore),
      layout: Context.get(context, LayoutStore),
      places: Context.get(context, PlaceStore),
    };
  });

it.effect(
  "the page answers the main process once its layout, its drafts and its places are written, and has no answer once its services are gone",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(Layer.orDie(deviceDbAt()));
      const { drafts, layout, places, scope } = yield* pageOver(database);
      const sql = Context.get(database, SqlClient.SqlClient);
      const changes = [
        Effect.sync(() => layout.save(saved)),
        drafts.update(session, (draft) => ({ ...draft, text: "hello" })),
        places.of("tab-1", "a.txt").keep({ top: 900 }),
      ];
      for (const change of changes) {
        const busy = yield* Deferred.make<void>();
        yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
        yield* turns;
        yield* change;
        const asked = yield* ask;
        yield* turns;
        expect(asked.answered).toBe(false);
        yield* Deferred.succeed(busy, undefined);
        yield* turns;
        expect(asked.answered).toBe(true);
      }
      yield* Scope.close(scope, Exit.void);
      expect(Reflect.has(globalThis, pageWritten)).toBe(false);
    }).pipe(Effect.scoped),
);

it.effect(
  "the page's answer waits also for a layout that changed while an image of a draft was still being read",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(Layer.orDie(deviceDbAt()));
      const store = Context.get(database, KeyValueStore.KeyValueStore);
      const free = yield* Deferred.make<void>();
      const { drafts, layout } = yield* pageOver(
        Context.add(database, KeyValueStore.KeyValueStore, {
          ...store,
          set: (key, value) => Effect.andThen(Deferred.await(free), store.set(key, value)),
        }),
      );
      const read = Promise.withResolvers<ArrayBuffer>();
      const image = Object.assign(new File([], "a.png", { type: "image/png" }), {
        arrayBuffer: () => read.promise,
      });
      yield* drafts.attach(session, [image]);
      const asked = yield* ask;
      yield* turns;
      layout.save(saved);
      read.resolve(new ArrayBuffer(1));
      yield* turns;
      expect(asked.answered).toBe(false);
      yield* Deferred.succeed(free, undefined);
      yield* turns;
      expect(asked.answered).toBe(true);
    }).pipe(Effect.scoped),
);

it.effect(
  "the page's answer waits also for a draft that is moving to another id, and the database then holds it under the new id alone",
  () =>
    Effect.gen(function* () {
      const database = yield* Layer.build(Layer.orDie(deviceDbAt()));
      const { drafts } = yield* pageOver(database);
      const sql = Context.get(database, SqlClient.SqlClient);
      const fresh = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2");
      yield* drafts.update(session, (draft) => ({ ...draft, text: "hello" }));
      yield* drafts.written;
      const busy = yield* Deferred.make<void>();
      yield* sql.withTransaction(Deferred.await(busy)).pipe(Effect.forkScoped);
      yield* turns;
      yield* Effect.forkChild(drafts.move(session, fresh));
      yield* turns;
      const asked = yield* ask;
      yield* turns;
      expect(asked.answered).toBe(false);
      yield* Deferred.succeed(busy, undefined);
      yield* turns;
      expect(asked.answered).toBe(true);
      const rows = yield* sql<{
        readonly session: string;
      }>`SELECT draft ->> 'session' AS session FROM device_drafts`;
      expect(rows.map((row) => row.session)).toStrictEqual([fresh]);
    }).pipe(Effect.scoped),
);
