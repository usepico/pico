import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export { OfferLink, type PairingOffer } from "./offer-link.ts";
export { RelayUrl } from "./relay-url.ts";

export const DeviceId = Schema.String.check(
  Schema.isPattern(/^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u, {
    expected: "a ULID, 26 uppercase Crockford base32 characters starting with 0-7",
  }),
).pipe(Schema.brand("DeviceId"));
export type DeviceId = typeof DeviceId.Type;

const Millis = Schema.Int.annotate({ description: "Milliseconds since the Unix epoch" });

export const Device = Schema.Struct({
  id: DeviceId,
  name: Schema.String.annotate({ description: "The name the phone gave when it paired" }),
  pairedAt: Millis,
  lastSeenAt: Schema.Int.annotate({
    description: "When the phone last connected, in milliseconds since the Unix epoch",
  }),
});
export type Device = typeof Device.Type;

export const RelayApi = Plugin.api("pico/relay", {
  actions: {
    offer: Action.define({
      description:
        "Make a link that pairs one phone with this pico: the first phone to use it before expiresAt can call every action until it is revoked, so show it only to the user. A new link replaces the one before it, and a restart of pico voids it. Fails when no relay is set.",
      output: Schema.Struct({ link: Schema.String, expiresAt: Millis }),
    }),
    devices: Action.define({
      description: "List the paired phones, in the order they paired.",
      output: Schema.Array(Device),
    }),
    watch: Action.define({
      description:
        "Stream the paired phones, in the order they paired. The first item is the current list; each time a phone pairs or is revoked, the next item is the whole new list, which equals the one before it when a phone paired and was revoked in between. A phone that connects again sends no item, so lastSeenAt can be old: call devices for the current one.",
      stream: true,
      output: Schema.Array(Device),
    }),
    revoke: Action.define({
      description:
        "Unpair a phone, end its connections, and void the latest link if no phone has used it, because the revoked phone may have made it. The phone needs a new link to pair again. Revoking an id that is not paired changes nothing.",
      input: Schema.Struct({ id: DeviceId }),
      output: Schema.Null,
    }),
  },
});
