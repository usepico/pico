// Derived from Paseo packages/relay@d13438b src/cloudflare-adapter.ts (Apache-2.0, Copyright (c) 2025-present Mohamed Boudra); modified for pico.
import * as Effect from "effect/Effect";
import type { Peer } from "@usepico/relay-channel/route";
import { makeRoom, route, type Room } from "./room.ts";

interface CloudflareWebSocket {
  send(message: string | Uint8Array): void;
  close(code: number, reason: string): void;
  serializeAttachment(peer: Peer | null): void;
  deserializeAttachment(): Peer | null;
}

interface DurableObjectState {
  acceptWebSocket(socket: CloudflareWebSocket, tags: Array<string>): void;
  getWebSockets(tag: string): Array<CloudflareWebSocket>;
}

interface DurableObjectId {
  toString(): string;
}

interface DurableObjectStub {
  fetch(request: Request): Promise<Response>;
}

interface DurableObjectNamespace {
  idFromName(name: string): DurableObjectId;
  get(id: DurableObjectId): DurableObjectStub;
}

interface Env {
  readonly RELAY: DurableObjectNamespace;
}

interface SwitchingProtocolsInit extends ResponseInit {
  readonly webSocket: CloudflareWebSocket;
}

declare const WebSocketPair: new () => {
  readonly 0: CloudflareWebSocket;
  readonly 1: CloudflareWebSocket;
};

export class RelayDurableObject {
  readonly #room: Room<CloudflareWebSocket>;

  constructor(state: DurableObjectState) {
    this.#room = makeRoom<CloudflareWebSocket>({
      accept: (socket, tags, peer) => {
        state.acceptWebSocket(socket, [...tags]);
        socket.serializeAttachment(peer);
      },
      sockets: (tag) =>
        state.getWebSockets(tag).filter((socket) => socket.deserializeAttachment() !== null),
      peer: (socket) => socket.deserializeAttachment() ?? undefined,
      leave: (socket) => {
        const peer = socket.deserializeAttachment() ?? undefined;
        socket.serializeAttachment(null);
        return peer;
      },
      send: (socket, frame) => socket.send(frame),
      close: (socket, code, reason) => socket.close(code, reason),
      schedule: (delay, task) => {
        Effect.runFork(Effect.sync(task).pipe(Effect.delay(delay)));
      },
    });
  }

  fetch(request: Request): Response {
    const target = route(request);
    if (target instanceof Response) return target;
    const refused = this.#room.refuses(target.peer);
    if (refused !== undefined) return refused;
    const pair = new WebSocketPair();
    this.#room.open(pair[1], target.peer);
    const init: SwitchingProtocolsInit = { status: 101, webSocket: pair[0] };
    return new Response(null, init);
  }

  webSocketMessage(socket: CloudflareWebSocket, message: string | ArrayBuffer): void {
    this.#room.message(socket, typeof message === "string" ? message : new Uint8Array(message));
  }

  webSocketClose(socket: CloudflareWebSocket): void {
    this.#room.close(socket);
    // workerd leaves the answer to a hibernatable websocket's close frame to this handler.
    socket.close(1000, "");
  }

  // workerd reports a socket that broke the websocket protocol here, and never in webSocketClose.
  webSocketError(socket: CloudflareWebSocket): void {
    this.#room.close(socket);
    socket.close(1011, "WebSocket error");
  }
}

export default {
  fetch: (request: Request, env: Env): Response | Promise<Response> => {
    const target = route(request);
    if (target instanceof Response) return target;
    return env.RELAY.get(env.RELAY.idFromName(target.serverId)).fetch(request);
  },
};
