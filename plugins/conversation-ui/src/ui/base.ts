import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { type Row, rowTypes } from "../api.ts";

const decodeFields = Schema.decodeUnknownOption(Schema.Record(Schema.String, Schema.Json));

export const withBase = (rows: ReadonlyArray<Row>, base: string | null): ReadonlyArray<Row> =>
  base === null
    ? rows
    : rows.map((row) => {
        if (row.type !== rowTypes.assistant) return row;
        const fields = Option.getOrUndefined(decodeFields(row.data));
        return fields === undefined ? row : { ...row, data: { ...fields, base } };
      });
