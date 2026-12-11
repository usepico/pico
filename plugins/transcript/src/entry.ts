import * as Schema from "effect/Schema";
import { Seq, SessionId } from "./ids.ts";

const isWellFormed = Schema.makeFilter((text: string) => text.isWellFormed(), {
  expected: "a string without lone surrogates",
});

export const Kind = Schema.NonEmptyString.check(isWellFormed);
export const Key = Schema.NonEmptyString.check(isWellFormed);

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
