import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as SqlClient from "effect/sql/SqlClient";
import placeTables from "./migrations/0001-places.ts";

export const placesPerTab = 20;

// The places of one tab, the content kept longest ago first.
export const Places = Schema.Array(Schema.Tuple([Schema.String, Schema.Json])).check(
  Schema.isMaxLength(placesPerTab),
);
const PlacesJson = Schema.fromJsonString(Places);
const encodePlaces = Schema.encodeSync(PlacesJson);
const encodeTabs = Schema.encodeSync(Schema.fromJsonString(Schema.Array(Schema.String)));
const decodeRow = Schema.decodeUnknownEffect(
  Schema.Struct({ tab: Schema.String, places: PlacesJson }),
);

const over = (sql: SqlClient.SqlClient, pico: string) => ({
  all: sql`SELECT tab, places FROM device_tab_places WHERE pico = ${pico}`.pipe(
    Effect.flatMap((rows) => Effect.partition(rows, (row) => decodeRow(row))),
    Effect.tap(([, unread]) =>
      Effect.forEach(unread, (error) =>
        Effect.logWarning("the places of a tab could not be read", error),
      ),
    ),
    Effect.map(([read]) => read),
  ),
  save: (tab: string, places: typeof Places.Type) =>
    places.length === 0
      ? sql`DELETE FROM device_tab_places WHERE pico = ${pico} AND tab = ${tab}`
      : sql`
          INSERT INTO device_tab_places (pico, tab, places)
          VALUES (${pico}, ${tab}, ${encodePlaces(places)})
          ON CONFLICT (pico, tab) DO UPDATE SET places = excluded.places
        `,
  keepOnly: (tabs: ReadonlyArray<string>) => sql`
    DELETE FROM device_tab_places
    WHERE pico = ${pico} AND tab NOT IN (SELECT value FROM json_each(${encodeTabs(tabs)}))
  `,
});

export const devicePlaces = (pico: string) =>
  Effect.gen(function* () {
    const sql = yield* SqlClient.SqlClient;
    yield* Effect.catch(placeTables, (error) =>
      Effect.logWarning("this device cannot store places", error),
    );
    return over(sql, pico);
  });
