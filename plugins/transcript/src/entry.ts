import * as Schema from "effect/Schema";
import { Seq, SessionId } from "./ids.ts";

export const Kind = Schema.NonEmptyString;
export const Key = Schema.NonEmptyString;

export const Entry = Schema.Struct({
  seq: Seq,
  session: SessionId,
  at: Schema.Int,
  kind: Kind,
  key: Schema.NullOr(Key),
  data: Schema.Json,
});
export type Entry = typeof Entry.Type;

const NewEntry = Schema.Struct({ kind: Kind, key: Schema.optionalKey(Key), data: Schema.Json });

const hasUniqueKeys = Schema.makeFilter(
  (entries: ReadonlyArray<typeof NewEntry.Type>) => {
    const keys = entries.flatMap(({ key }) => (key === undefined ? [] : [key]));
    return new Set(keys).size === keys.length;
  },
  { expected: "entries whose keys are all different" },
);

export const NewEntries = Schema.NonEmptyArray(NewEntry).check(hasUniqueKeys);
export type NewEntries = typeof NewEntries.Type;
