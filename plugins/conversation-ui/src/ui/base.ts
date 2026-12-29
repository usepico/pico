import { type Row, rowTypes } from "../api.ts";

export const withBase = (rows: ReadonlyArray<Row>, base: string | null): ReadonlyArray<Row> =>
  base === null
    ? rows
    : rows.map((row) =>
        row.type === rowTypes.assistant &&
        typeof row.data === "object" &&
        row.data !== null &&
        !Array.isArray(row.data)
          ? { ...row, data: { ...row.data, base } }
          : row,
      );
