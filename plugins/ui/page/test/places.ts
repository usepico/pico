// A window's PlaceStore over a device database in a file, and what a test reads of both.
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import type * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as SqlClient from "effect/sql/SqlClient";
import type * as Statement from "effect/sql/Statement";
import { Leaving, PlaceStore, PlacesLive } from "@usepico/ui-page/front-end";
import { deviceDbAt } from "@usepico/ui-page/testing";

// The window's store until close. leave gives the statements the window hands the database worker as
// its page goes.
export const openPlaces = (
  file: string,
  pico = "a/",
  throttle: "0 millis" | "1 hour" = "0 millis",
) =>
  Effect.gen(function* () {
    const scope = yield* Scope.fork(yield* Effect.scope);
    const database = yield* Layer.buildWithScope(Layer.orDie(deviceDbAt(file)), scope);
    let leave = (): ReadonlyArray<Statement.Statement<unknown>> => [];
    const context = yield* Layer.buildWithScope(PlacesLive(pico, throttle), scope).pipe(
      Effect.provideContext(
        Context.add(
          database,
          Leaving,
          Leaving.of({
            run: (statements) =>
              Effect.sync(() => {
                leave = statements;
              }),
          }),
        ),
      ),
    );
    const sql = Context.get(database, SqlClient.SqlClient);
    const places = Context.get(context, PlaceStore);
    return {
      places,
      sql,
      leave: () => leave(),
      close: Scope.close(scope, Exit.void),
      rows: Effect.map(
        sql<{ readonly tab: string }>`SELECT tab FROM device_tab_places ORDER BY tab`,
        (rows) => rows.map(({ tab }) => tab),
      ),
    };
  });

export type Window = Effect.Success<ReturnType<typeof openPlaces>>;

// Closes the window as a reload does: the worker still runs what the page handed it as it went.
export const reload = (window: Window, file: string) =>
  Effect.gen(function* () {
    const last = window.leave();
    yield* window.close;
    const database = yield* Layer.build(Layer.orDie(deviceDbAt(file)));
    const sql = Context.get(database, SqlClient.SqlClient);
    for (const statement of last) yield* sql.unsafe(...statement.compile());
  }).pipe(Effect.scoped);

export const lastOf = ({ places }: Window, tab: string, content: string) =>
  places.of(tab, content).last;

export const keptBy = ({ places }: Window, tab: string, content: string, place: Schema.Json) =>
  places.of(tab, content).keep(place);
