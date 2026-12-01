import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Entry, SessionId } from "@pico/plugin-api";

class CorruptEntry extends Schema.TaggedError<CorruptEntry, { readonly brand: unique symbol }>()(
  "CorruptEntry",
  {
    session: SessionId,
    seq: Schema.Finite,
    message: Schema.String,
  },
) {}

const InputData = Schema.fromJsonString(
  Entry.pipe(Schema.toTaggedUnion("kind")).cases.input.fields.data,
);
export type Input = typeof InputData.Type;

export const encodeInput = Schema.encodeEffect(InputData);
const decodeJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Unknown));
const decodeEntry = Schema.decodeUnknownEffect(Entry);

export interface Row {
  readonly seq: number;
  readonly session: string;
  readonly at: number;
  readonly kind: string;
  readonly data: string;
}

export const decodeRow = (session: SessionId, row: Row) =>
  decodeJson(row.data).pipe(
    Effect.flatMap((data) => decodeEntry({ ...row, data })),
    Effect.mapError((error) => new CorruptEntry({ session, seq: row.seq, message: error.message })),
  );
