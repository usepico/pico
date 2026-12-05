import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";

export const prettyJson = (value: Schema.Json) =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Json, { space: 2 }))(value));

export const compactJson = (value: Schema.Json) =>
  Effect.orDie(Schema.encodeEffect(Schema.fromJsonString(Schema.Json))(value));

export const parsedJson = Schema.decodeUnknownEffect(Schema.fromJsonString(Schema.Json));
