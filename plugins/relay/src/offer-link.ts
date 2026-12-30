import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { RelayUrl } from "./relay-url.ts";

const base64UrlOf32Bytes = Schema.String.check(
  Schema.isPattern(/^[\w-]{43}$/u, { expected: "32 bytes as 43 base64url characters" }),
);

export const Key = base64UrlOf32Bytes.pipe(Schema.decodeTo(Schema.Uint8ArrayFromBase64Url));

const PairingOffer = Schema.Struct({
  relay: RelayUrl,
  serverId: base64UrlOf32Bytes.pipe(Schema.brand("ServerId")),
  serverKey: Key,
  secret: base64UrlOf32Bytes,
});
export type PairingOffer = typeof PairingOffer.Type;

const prefix = "usepico://pair?offer=";

// Decodes to what @usepico/device-channel's connect takes, beside the secret for its Pair frame.
export const OfferLink = Schema.String.check(Schema.isStartingWith(prefix)).pipe(
  Schema.decodeTo(
    Schema.StringFromBase64Url,
    SchemaTransformation.transform({
      decode: (link) => link.slice(prefix.length),
      encode: (offer) => `${prefix}${offer}`,
    }),
  ),
  Schema.decodeTo(Schema.fromJsonString(PairingOffer)),
);
