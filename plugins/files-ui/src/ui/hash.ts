import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import { ContentHash } from "../schemas.ts";

const plain = (data: Uint8Array): Uint8Array<ArrayBuffer> =>
  data.buffer instanceof ArrayBuffer
    ? new Uint8Array(data.buffer, data.byteOffset, data.length)
    : new Uint8Array(data);

// The lowercase hex SHA-256 of the bytes, as pico's read answers for the same bytes.
export const sha256 = (data: Uint8Array) =>
  Effect.promise(async () =>
    Array.from(new Uint8Array(await crypto.subtle.digest("SHA-256", plain(data))), (byte) =>
      byte.toString(16).padStart(2, "0"),
    ).join(""),
  );

export const hashOf = (text: string) =>
  Option.getOrUndefined(Schema.decodeUnknownOption(ContentHash)(text));
