import * as Schema from "effect/Schema";
import * as SchemaTransformation from "effect/SchemaTransformation";
import { RelayUrl } from "./relay-url.ts";

const base64UrlOf32Bytes = Schema.String.check(
  Schema.isPattern(/^[\w-]{43}$/u, { expected: "32 bytes as 43 base64url characters" }),
);

export const Key = base64UrlOf32Bytes.pipe(Schema.decodeTo(Schema.Uint8ArrayFromBase64Url));

const ServerId = Schema.String.check(Schema.isPattern(/^[\w-]{1,64}$/u)).pipe(
  Schema.brand("ServerId"),
);

export const Route = Schema.Union([
  Schema.TaggedStruct("Relay", { relay: RelayUrl, serverId: ServerId }),
]);
export type Route = typeof Route.Type;

const PairingOffer = Schema.Struct({
  hostKey: Key,
  secret: base64UrlOf32Bytes,
  routes: Schema.NonEmptyArray(Route),
});
export type PairingOffer = typeof PairingOffer.Type;

const prefix = "usepico://pair?offer=";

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
