// Derived from Paseo packages/relay@d13438b src/cloudflare-adapter.ts (Apache-2.0, Copyright (c) 2025-present Mohamed Boudra); modified for pico.
import * as Duration from "effect/Duration";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import {
  ConnectionId,
  ControlMessage,
  type Peer,
  relayPath,
  routeSecretIn,
  ServerId,
  serverIdOf,
} from "@usepico/relay-channel/route";

export type Frame = string | Uint8Array;

export interface Target {
  readonly serverId: ServerId;
  readonly peer: Peer;
}

export interface Host<S> {
  readonly accept: (socket: S, tags: ReadonlyArray<string>, peer: Peer) => void;
  readonly sockets: (tag: string) => ReadonlyArray<S>;
  readonly peer: (socket: S) => Peer | undefined;
  readonly leave: (socket: S) => Peer | undefined;
  readonly send: (socket: S, frame: Frame) => void;
  readonly close: (socket: S, code: number, reason: string) => void;
  readonly schedule: (delay: Duration.Duration, run: () => void) => void;
}

export interface Room<S> {
  readonly refuses: (peer: Peer) => Response | undefined;
  readonly open: (socket: S, peer: Peer) => void;
  readonly message: (socket: S, frame: Frame) => void;
  readonly close: (socket: S) => void;
}

const pendingFrameLimit = 200;
const pendingConnectionBytes = 64 * 1024;
const pendingRoomBytes = 1024 * 1024;

const utf8Length = (text: string) => {
  let bytes = 0;
  for (let index = 0; index < text.length; index++) {
    const code = text.charCodeAt(index);
    const pair =
      code >= 0xd800 && code <= 0xdbff && (text.charCodeAt(index + 1) & 0xfc00) === 0xdc00;
    if (pair) index++;
    bytes += code < 0x80 ? 1 : code < 0x800 ? 2 : pair ? 4 : 3;
  }
  return bytes;
};
const nudgeDelay = Duration.seconds(10);
const resetDelay = Duration.seconds(5);

const decodeServerId = Schema.decodeUnknownOption(ServerId);
const decodeConnectionId = Schema.decodeUnknownOption(ConnectionId);
const encodeControl = Schema.encodeSync(ControlMessage);

const reject = (status: number, reason: string) => new Response(reason, { status });

export const route = (request: Request): Response | Target => {
  const url = new URL(request.url);
  if (url.pathname === "/health") return new Response("ok");
  if (url.pathname !== relayPath) return reject(404, "Not found");
  const serverId = decodeServerId(url.searchParams.get("serverId"));
  if (Option.isNone(serverId)) return reject(400, "Invalid serverId");
  const role = url.searchParams.get("role");
  if (role !== "server" && role !== "client") return reject(400, "Invalid role");
  if (role === "server") {
    const secret = routeSecretIn(request.headers.get("authorization"));
    if (Option.isNone(secret)) return reject(401, "Missing route secret");
    if (serverIdOf(secret.value) !== serverId.value) return reject(403, "Wrong route secret");
  }
  const rawConnectionId = url.searchParams.get("connectionId");
  let peer: Peer;
  if (rawConnectionId === null) {
    if (role === "client") return reject(400, "Missing connectionId");
    peer = { role: "control" };
  } else {
    const connectionId = decodeConnectionId(rawConnectionId);
    if (Option.isNone(connectionId)) return reject(400, "Invalid connectionId");
    peer = { role, connectionId: connectionId.value };
  }
  if (request.headers.get("upgrade")?.toLowerCase() !== "websocket") {
    return reject(426, "Expected WebSocket upgrade");
  }
  return { serverId: serverId.value, peer };
};

const controlTag = "server-control";
const serverTag = (connectionId: ConnectionId) => `server:${connectionId}`;
const clientTag = (connectionId: ConnectionId) => `client:${connectionId}`;

export function makeRoom<S>(host: Host<S>): Room<S> {
  const pending = new Map<ConnectionId, { frames: Array<Frame>; bytes: number }>();
  let pendingBytes = 0;

  const takePending = (connectionId: ConnectionId) => {
    const buffered = pending.get(connectionId);
    if (buffered === undefined) return [];
    pending.delete(connectionId);
    pendingBytes -= buffered.bytes;
    return buffered.frames;
  };

  const connectionIds = () =>
    host.sockets("client").flatMap((socket) => {
      const peer = host.peer(socket);
      return peer?.role === "client" ? [peer.connectionId] : [];
    });

  const notifyControl = (message: ControlMessage) => {
    const text = encodeControl(message);
    for (const control of host.sockets(controlTag)) host.send(control, text);
  };

  const refuses = (peer: Peer) =>
    peer.role === "client" && host.sockets(clientTag(peer.connectionId)).length > 0
      ? reject(409, "Connection id in use")
      : undefined;

  const departed = (peer: Peer) => {
    switch (peer.role) {
      case "control":
        return;
      case "server":
        if (host.sockets(serverTag(peer.connectionId)).length > 0) return;
        for (const client of host.sockets(clientTag(peer.connectionId))) {
          end(client, 1012, "Server disconnected");
        }
        return;
      case "client":
        takePending(peer.connectionId);
        for (const server of host.sockets(serverTag(peer.connectionId))) {
          end(server, 1001, "Client disconnected");
        }
        notifyControl({ type: "disconnected", connectionId: peer.connectionId });
        return;
    }
  };

  const close = (socket: S) => {
    const peer = host.leave(socket);
    if (peer !== undefined) departed(peer);
  };

  // A peer may never answer the close frame, so the socket leaves the room before it is sent.
  const end = (socket: S, code: number, reason: string) => {
    close(socket);
    host.close(socket, code, reason);
  };

  const whileAwaitingServer = (
    client: S,
    connectionId: ConnectionId,
    delay: Duration.Duration,
    act: () => void,
  ) =>
    host.schedule(delay, () => {
      if (host.peer(client) === undefined) return;
      if (host.sockets(serverTag(connectionId)).length > 0) return;
      act();
    });

  const open = (socket: S, peer: Peer) => {
    switch (peer.role) {
      case "control": {
        const previous = host.sockets(controlTag);
        host.accept(socket, [controlTag], peer);
        for (const replaced of previous) end(replaced, 1008, "Replaced by new connection");
        host.send(socket, encodeControl({ type: "sync", connectionIds: connectionIds() }));
        return;
      }
      case "server": {
        const previous = host.sockets(serverTag(peer.connectionId));
        host.accept(socket, ["server", serverTag(peer.connectionId)], peer);
        for (const replaced of previous) end(replaced, 1008, "Replaced by new connection");
        const frames = takePending(peer.connectionId);
        for (const frame of frames) host.send(socket, frame);
        return;
      }
      case "client": {
        const { connectionId } = peer;
        host.accept(socket, ["client", clientTag(connectionId)], peer);
        notifyControl({ type: "connected", connectionId });
        whileAwaitingServer(socket, connectionId, nudgeDelay, () => {
          notifyControl({ type: "sync", connectionIds: connectionIds() });
          whileAwaitingServer(socket, connectionId, resetDelay, () => {
            for (const control of host.sockets(controlTag)) {
              end(control, 1011, "Control unresponsive");
            }
          });
        });
        return;
      }
    }
  };

  const message = (socket: S, frame: Frame) => {
    const peer = host.peer(socket);
    if (peer === undefined) return;
    switch (peer.role) {
      case "control":
        return;
      case "server":
        for (const client of host.sockets(clientTag(peer.connectionId))) host.send(client, frame);
        return;
      case "client": {
        const servers = host.sockets(serverTag(peer.connectionId));
        if (servers.length > 0) {
          for (const server of servers) host.send(server, frame);
          return;
        }
        const buffered = pending.get(peer.connectionId) ?? { frames: [], bytes: 0 };
        const bytes = typeof frame === "string" ? utf8Length(frame) : frame.byteLength;
        if (
          buffered.frames.length === pendingFrameLimit ||
          buffered.bytes + bytes > pendingConnectionBytes ||
          pendingBytes + bytes > pendingRoomBytes
        ) {
          end(socket, 1009, "Too much buffered before the server connected");
          return;
        }
        buffered.frames.push(frame);
        buffered.bytes += bytes;
        pendingBytes += bytes;
        pending.set(peer.connectionId, buffered);
        return;
      }
    }
  };

  for (const socket of host.sockets("client")) {
    const peer = host.peer(socket);
    if (peer?.role === "client" && host.sockets(serverTag(peer.connectionId)).length === 0) {
      end(socket, 1012, "Relay restarted before the server connected");
    }
  }

  return { refuses, open, message, close };
}
