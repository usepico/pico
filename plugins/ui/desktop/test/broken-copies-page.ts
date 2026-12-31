// The window's page on a device whose database cannot store copies: a view named device_copies stands where
// the table of copies goes, so each statement on copies fails while everything else works.
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as SqlClient from "effect/sql/SqlClient";
import { deviceDb } from "@usepico/ui-page/browser";
import { importBeside } from "@usepico/ui-page/front-end";
import { launchWindow } from "@usepico/ui-desktop/window";

const sabotaged = Layer.effectDiscard(
  Effect.flatMap(
    SqlClient.SqlClient,
    (sql) => sql`CREATE VIEW IF NOT EXISTS device_copies AS SELECT 1 AS id`,
  ),
).pipe(Layer.provideMerge(deviceDb));

launchWindow({ importEntry: importBeside, store: sabotaged });
