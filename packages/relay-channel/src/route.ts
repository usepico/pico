import { sha256 } from "@noble/hashes/sha2.js";
import { concatBytes, randomBytes } from "@noble/hashes/utils.js";
import * as Base64Url from "effect/encoding/Base64Url";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";

const id = Schema.String.check(Schema.isPattern(/^[A-Za-z0-9_-]{1,64}$/u));

export const ServerId = id.pipe(Schema.brand("ServerId"));
export type ServerId = typeof ServerId.Type;

export const ConnectionId = id.pipe(Schema.brand("ConnectionId"));
export type ConnectionId = typeof ConnectionId.Type;

export type Peer =
  | { readonly role: "control" }
  | { readonly role: "server" | "client"; readonly connectionId: ConnectionId };

// Cloudflare closes a websocket that sends a Durable Object a larger message. The channel of
// @usepico/device-channel sends records up to its maxRecordBytes, so keep this at least that.
export const maxMessageBytes = 32 * 1024 * 1024;

export const relayPath = "/ws";

export const relayUrl = (relay: string, serverId: ServerId, peer: Peer): string => {
  const query = new URLSearchParams({
    serverId,
    role: peer.role === "control" ? "server" : peer.role,
    ...(peer.role === "control" ? {} : { connectionId: peer.connectionId }),
  });
  return `${relay}${relayPath}?${query.toString()}`;
};

export const clientUrl = (relay: string, serverId: ServerId): string =>
  relayUrl(relay, serverId, {
    role: "client",
    connectionId: ConnectionId.make(Base64Url.encode(randomBytes(16))),
  });

const routeSecretBytes = 32;
const serverIdDomain = new TextEncoder().encode("usepico-relay-route:");

export const serverIdOf = (routeSecret: Uint8Array): ServerId =>
  ServerId.make(Base64Url.encode(sha256(concatBytes(serverIdDomain, routeSecret))));

const bearer = /^Bearer ([A-Za-z0-9_-]+)$/u;

export const routeSecretIn = (authorization: string | null): Option.Option<Uint8Array> =>
  Option.fromNullishOr(bearer.exec(authorization ?? "")?.[1]).pipe(
    Option.flatMap((encoded) => Result.getSuccess(Base64Url.decode(encoded))),
    Option.filter((secret) => secret.byteLength === routeSecretBytes),
  );

export interface ServerRoute {
  readonly relay: string;
  readonly routeSecret: Uint8Array;
}

export const serverDial = ({ relay, routeSecret }: ServerRoute, connectionId?: ConnectionId) => ({
  url: relayUrl(
    relay,
    serverIdOf(routeSecret),
    connectionId === undefined ? { role: "control" } : { role: "server", connectionId },
  ),
  headers: { authorization: `Bearer ${Base64Url.encode(routeSecret)}` },
});

export const ControlMessage = Schema.fromJsonString(
  Schema.Union([
    Schema.Struct({ type: Schema.Literal("sync"), connectionIds: Schema.Array(ConnectionId) }),
    Schema.Struct({
      type: Schema.Literals(["connected", "disconnected"]),
      connectionId: ConnectionId,
    }),
  ]),
);
export type ControlMessage = typeof ControlMessage.Type;
