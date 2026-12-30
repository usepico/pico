import * as Schema from "effect/Schema";
import { Plugin } from "@usepico/kernel-api";
import { EmbedView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const csvTable = "acme/csv-ui/table";

export const CsvUiApi = Plugin.api("acme/csv-ui", {});

export const Table = EmbedView(csvTable);

export const CsvUi = UiPlugin.api("acme/csv-ui", { features: [Table] });

export const Rows = Schema.Struct({ rows: Schema.Array(Schema.Array(Schema.String)) });
