import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import type * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import { type Client, connectWith, type Transport } from "./connect.ts";
import type { Endpoint } from "./endpoint.ts";
import type { NotRunning } from "./not-running.ts";
import { unopened } from "./probe.ts";
import type { ProtocolMismatch } from "./protocol-mismatch.ts";

export type { Client } from "./connect.ts";
export { Disconnected } from "./disconnected.ts";
export { NotRunning } from "./not-running.ts";
export { protocolVersion, ServerRpcs } from "./protocol.ts";
export { ProtocolMismatch } from "./protocol-mismatch.ts";
export { type Endpoint, readEndpoint } from "./server-file.ts";

// Bun's close() waits about 30 s for a frozen server's close frame and keeps the process alive.
const bun: Transport = {
  socket: (url, openTimeout) =>
    Layer.effect(
      Socket.Socket,
      Socket.fromWebSocket(
        Effect.acquireRelease(
          Effect.sync(() => new WebSocket(url)),
          (socket) => Effect.sync(() => socket.terminate()),
        ),
        { openTimeout, disableReconnects: true },
      ),
    ),
  unopened,
};

export const connect = (
  endpoint: Endpoint,
): Effect.Effect<Client, NotRunning | ProtocolMismatch, Scope.Scope> => connectWith(bun, endpoint);
