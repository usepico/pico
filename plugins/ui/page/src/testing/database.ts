import * as SqliteClient from "@effect/sql-sqlite-bun/SqliteClient";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import { staying } from "./leaving.ts";

// The device database as deviceDb builds it, in the file or else in memory.
export const deviceDbAt = (filename = ":memory:") =>
  KeyValueStore.layerSql().pipe(
    Layer.provideMerge(SqliteClient.layer({ filename })),
    Layer.merge(staying),
  );
