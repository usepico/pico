import type { ServerWebSocket } from "bun";
import * as Effect from "effect/Effect";
import * as FiberSet from "effect/FiberSet";
import type * as Scope from "effect/Scope";
import { maxMessageBytes, type ServerId } from "@usepico/relay-channel";
import { makeRoom, route, type Room, type Target } from "./room.ts";

export interface ObservedFrame {
  readonly role: "client" | "server";
  readonly connectionId: string;
  readonly data: string | Uint8Array;
}

export interface ServeOptions {
  readonly observe?: (frame: ObservedFrame) => void;
}

type Socket = ServerWebSocket<Target>;

interface LocalRoom {
  readonly room: Room<Socket>;
  readonly members: Map<Socket, ReadonlyArray<string>>;
}

// For tests. WRANGLER_SEND_METRICS=false wrangler dev in this package's directory runs the real
// runtime.
export const serve = (
  options: ServeOptions = {},
): Effect.Effect<{ readonly url: string }, never, Scope.Scope> =>
  Effect.gen(function* () {
    const run = yield* FiberSet.makeRuntime();
    const rooms = new Map<ServerId, LocalRoom>();

    const roomOf = (serverId: ServerId): LocalRoom => {
      const existing = rooms.get(serverId);
      if (existing !== undefined) return existing;
      const members = new Map<Socket, ReadonlyArray<string>>();
      const room = makeRoom<Socket>({
        accept: (socket, tags) => {
          members.set(socket, tags);
        },
        sockets: (tag) =>
          [...members].flatMap(([socket, tags]) => (tags.includes(tag) ? [socket] : [])),
        peer: (socket) => (members.has(socket) ? socket.data.peer : undefined),
        leave: (socket) => (members.delete(socket) ? socket.data.peer : undefined),
        send: (socket, frame) => {
          socket.send(frame);
        },
        close: (socket, code, reason) => socket.close(code, reason),
        schedule: (delay, task) => {
          run(Effect.sync(task).pipe(Effect.delay(delay)));
        },
      });
      const created = { room, members };
      rooms.set(serverId, created);
      return created;
    };

    const server = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.serve<Target>({
          hostname: "127.0.0.1",
          port: 0,
          fetch: (request, server) => {
            const target = route(request);
            if (target instanceof Response) return target;
            const refused = rooms.get(target.serverId)?.room.refuses(target.peer);
            if (refused !== undefined) return refused;
            if (server.upgrade(request, { data: target })) return undefined;
            return new Response("Expected WebSocket upgrade", { status: 426 });
          },
          websocket: {
            maxPayloadLength: maxMessageBytes,
            backpressureLimit: 0,
            open: (socket) => roomOf(socket.data.serverId).room.open(socket, socket.data.peer),
            message: (socket, data) => {
              const { serverId, peer } = socket.data;
              if (peer.role !== "control") {
                options.observe?.({ role: peer.role, connectionId: peer.connectionId, data });
              }
              roomOf(serverId).room.message(socket, data);
            },
            close: (socket) => {
              const { serverId } = socket.data;
              const { room, members } = roomOf(serverId);
              room.close(socket);
              if (members.size === 0) rooms.delete(serverId);
            },
          },
        }),
      ),
      (server) => Effect.promise(() => server.stop(true)),
    );

    return { url: `ws://127.0.0.1:${server.port}` };
  });
