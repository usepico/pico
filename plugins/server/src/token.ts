import * as Mac from "effect/crypto/Mac";
import * as SecureRandom from "effect/crypto/SecureRandom";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Effect from "effect/Effect";

const tokenBytes = 32;

export const makeToken = Effect.map(
  SecureRandom.SecureRandom.use((random) => random.randomBytes(tokenBytes)),
  Base64Url.encode,
).pipe(Effect.provide(SecureRandom.layerWebCrypto));

const encoder = new TextEncoder();

export const tokenMatches = (token: string, given: string | null) =>
  given !== null && Mac.timingSafeEqual(encoder.encode(token), encoder.encode(given));
