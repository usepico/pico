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

const cases = Entry.pipe(Schema.toTaggedUnion("kind")).cases;

const InputData = Schema.fromJsonString(cases.input.fields.data);
export type Input = typeof InputData.Type;

export const encodeInput = Schema.encodeEffect(InputData);

export const appended = {
  "run-start": cases["run-start"].fields.data,
  "model-result": cases["model-result"].fields.data,
  "action-result": cases["action-result"].fields.data,
  resume: cases.resume.fields.data,
  "run-end": cases["run-end"].fields.data,
} as const;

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
