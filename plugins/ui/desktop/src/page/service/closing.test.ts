import { expect, it } from "@effect/vitest";
import { Orientation } from "dockview";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import { SessionId } from "@usepico/transcript/api";
import { FrontEnd, LayoutStore, pageWritten } from "@usepico/ui-desktop/front-end";
import { DraftStore, shownTabs } from "@usepico/ui-page/front-end";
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

it.effect(
  "the page answers the main process once its layout and its drafts are both written, and has no answer once its services are gone",
  () =>
    Effect.gen(function* () {
      const { serverDir } = yield* picoHome;
      const launch = { _tag: "Home", serverDir } as const;
      const scope = yield* Scope.fork(yield* Effect.scope);
      const database = yield* Layer.build(Layer.orDie(deviceDbAt()));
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
      const sql = Context.get(database, SqlClient.SqlClient);
      const drafts = Context.get(context, DraftStore);
      const layout = Context.get(context, LayoutStore);
      const changes = [
        Effect.sync(() =>
          layout.save({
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
              },
            ],
          }),
        ),
        drafts.update(session, (draft) => ({ ...draft, text: "hello" })),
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
