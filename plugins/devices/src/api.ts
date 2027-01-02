import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { Route } from "./offer-link.ts";

export { OfferLink, type PairingOffer, Route } from "./offer-link.ts";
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
  name: Schema.String.annotate({ description: "The name the device gave when it paired" }),
  pairedAt: Millis,
  lastSeenAt: Schema.Int.annotate({
    description: "When the device last connected, in milliseconds since the Unix epoch",
  }),
});
export type Device = typeof Device.Type;

// The same schema as HostId in @usepico/device-channel, which an api entry may not import; the type is the same.
export const HostId = Schema.String.check(Schema.isPattern(/^[0-9a-f]{64}$/u)).pipe(
  Schema.brand("HostId"),
);

export const DevicesApi = Plugin.api("pico/devices", {
  actions: {
    offer: Action.define({
      description:
        "Make a link that pairs one device with this pico: the first device to use it before expiresAt can call every action until it is revoked, so show it only to the user. A new link replaces the one before it, and a restart of pico voids it. Fails when no transport offers a route, as when pico/relay is off or has no address. Waits up to 10 seconds. A call that fails or runs out of time leaves the last link valid.",
      timeout: Duration.seconds(10),
      output: Schema.Struct({
        link: Schema.String,
        expiresAt: Millis,
        hostName: Schema.String,
      }),
    }),
    host: Action.define({
      description:
        "Answer who this pico is: hostId, which stays the same for this pico home however it is reached, and hostName, the name a device shows for it. Use it to tell whether two routes lead to the same pico; offer answers the same hostName, but makes a link and fails without a route. Makes no link and voids none, works whether or not a transport is on, and waits up to 10 seconds for the computer's name.",
      timeout: Duration.seconds(10),
      output: Schema.Struct({ hostId: HostId, hostName: Schema.String }),
    }),
    devices: Action.define({
      description: "List the paired devices, in the order they paired.",
      output: Schema.Array(Device),
    }),
    watch: Action.define({
      description:
        "Stream the paired devices, in the order they paired. The first item is the current list; each time a device pairs or is revoked, the next item is the whole new list, which equals the one before it when a device paired and was revoked in between. A device that connects again sends no item, so lastSeenAt can be old: call devices for the current one.",
      stream: true,
      output: Schema.Array(Device),
    }),
    revoke: Action.define({
      description:
        "Unpair a device, end its connections, and void the latest link if no device has used it, because the revoked device may have made it. The device needs a new link to pair again. Revoking an id that is not paired changes nothing.",
      input: Schema.Struct({ id: DeviceId }),
      output: Schema.Null,
    }),
    ticket: Action.define({
      description:
        "Answer a websocket URL for a transport plugin to carry one device's connection to: the transport passes the device's bytes over it unread, and pico/devices does the encryption, pairing and admission behind it. The URL holds a ticket that works for the first connection within 10 seconds, only on this machine, and anyone who has it can start a handshake, so keep it out of logs and messages. Starts pico/devices's listener on loopback when it is the first call. A transport plugin asks for one ticket for each connection a device makes, and never touches the host key or a device. The websocket ends with close code 1000 when pico/devices means to end the connection, as for a rejected or revoked device, and with no close frame when pico/devices gave the connection's place to a newer one. Close the transport's side the same way.",
      output: Schema.Struct({ url: Schema.String }),
    }),
  },
  hooks: {
    routes: Hook.define({
      description:
        "Runs for each pico/devices/offer, to collect the routes by which a device can reach this pico; the value starts as an empty array. A transport plugin appends its route in an extend handler when it can carry a connection now: pico/relay adds none while it has no address. The link lists the routes in the order the value has them, and the device uses the first. offer fails when the value is empty. A handler that fails or runs past its timeout adds no route, and the others still count.",
      value: Schema.Array(Route),
      onFailure: "skip",
    }),
  },
});
