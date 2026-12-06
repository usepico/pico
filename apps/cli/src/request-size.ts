import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { maxRequestBytes } from "@pico/protocol";
import { UsageError } from "./exit-code.ts";

// effect/rpc sends a payload inside a request that adds its tag, id, trace ids and headers.
export const envelopeBytes = 256;

export const limitText = `${maxRequestBytes} bytes (${maxRequestBytes / 1024 / 1024} MiB)`;

const utf8 = new TextEncoder();

export const fitted = <A, I>(schema: Schema.Codec<A, I>) => {
  const encoded = Schema.encodeEffect(Schema.fromJsonString(schema));
  return Effect.fnUntraced(function* (payload: A) {
    const bytes = utf8.encode(yield* Effect.orDie(encoded(payload))).length + envelopeBytes;
    if (bytes > maxRequestBytes)
      return yield* new UsageError({
        message: `the request is too large: it needs ${bytes} bytes, more than the ${limitText} one request carries`,
      });
    return payload;
  });
};
