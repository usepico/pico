import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { describe, expect, it } from "vitest";
import { InputId, SessionId } from "@pico/plugin-api";

const notUlids = {
  empty: "",
  "25 characters": "01KDVDNA006WS0A7AS7VS1T4T",
  "27 characters": "01KDVDNA006WS0A7AS7VS1T4TR0",
  lowercase: "01kdvdna006ws0a7as7vs1t4tr",
  "I, outside Crockford base32": "01KDVDNA006WS0A7AS7VS1T4TI",
  "L, outside Crockford base32": "01KDVDNA006WS0A7AS7VS1T4TL",
  "O, outside Crockford base32": "01KDVDNA006WS0A7AS7VS1T4TO",
  "U, outside Crockford base32": "01KDVDNA006WS0A7AS7VS1T4TU",
  "first character 8": "81KDVDNA006WS0A7AS7VS1T4TR",
  "an unpaired surrogate": "01KDVDNA006WS0A7AS7VS1T4T\ud801",
};

const decoders: ReadonlyArray<
  readonly [string, (input: unknown) => Result.Result<string, unknown>]
> = [
  ["SessionId", Schema.decodeUnknownResult(SessionId)],
  ["InputId", Schema.decodeUnknownResult(InputId)],
];

describe.each(decoders)("%s", (_name, decode) => {
  it.each(["01KDVDNA006WS0A7AS7VS1T4TR", "7ZZZZZZZZZZZZZZZZZZZZZZZZZ"])(
    "decodes the ULID %s",
    (ulid) => {
      expect(Result.getOrThrow(decode(ulid))).toBe(ulid);
    },
  );

  it.each(Object.entries(notUlids))("rejects %s", (_spelling, text) => {
    expect(Result.isFailure(decode(text))).toBe(true);
  });
});
