import * as net from "node:net";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import * as Socket from "effect/socket/Socket";
import type { ActionFailed } from "@usepico/kernel-api";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";
import type { Client } from "@usepico/server/client";
import { connectOver } from "@usepico/server/protocol";

export const ticketUrl = (client: Client) =>
  Effect.gen(function* () {
    const outcome = yield* client.call(ServerApi.actions.ticket.name, {});
    if (outcome._tag === "Failure") return yield* Effect.die(outcome.message);
    return (outcome.output as typeof ServerApi.actions.ticket.output.Type).url;
  });

export const clientAt = (url: string) =>
  Socket.fromWebSocket(
    Effect.acquireRelease(
      Effect.sync(() => new WebSocket(url)),
      (ws) => Effect.sync(() => ws.terminate()),
    ),
    { disableReconnects: true },
  ).pipe(Effect.flatMap(connectOver));

// The status pico/server answers a websocket's opening request with, which is 101 when it takes it.
export const upgradeStatus = (url: string) =>
  Effect.callback<number>((resume) => {
    const { hostname, port, pathname, search } = new URL(url);
    const socket = net.connect(Number(port), hostname, () =>
      socket.write(
        `GET ${pathname}${search} HTTP/1.1\r\nHost: ${hostname}:${port}\r\nConnection: Upgrade\r\nUpgrade: websocket\r\nSec-WebSocket-Version: 13\r\nSec-WebSocket-Key: dGhlIHNhbXBsZSBub25jZQ==\r\n\r\n`,
      ),
    );
    socket.once("data", (head) => {
      resume(Effect.succeed(Number(head.toString("latin1").split(" ")[1])));
      socket.destroy();
    });
    socket.once("error", (error) => resume(Effect.die(error)));
  });

// A plugin whose started handler runs before pico/server's, and which asks for a ticket in it.
export const early = Effect.gen(function* () {
  const answered = yield* Deferred.make<{ readonly url: string }, ActionFailed>();
  const definition = Plugin.define(Plugin.api("acme/early", {}), {
    requires: [KernelApi, ServerApi],
    setup: () =>
      Effect.gen(function* () {
        const scope = yield* Scope.Scope;
        yield* Hooks.on(
          KernelApi.hooks.started,
          () =>
            Actions.call(ServerApi.actions.ticket, {}).pipe(
              Effect.exit,
              Effect.flatMap((exit) => Deferred.done(answered, exit)),
              Effect.forkIn(scope),
              Effect.asVoid,
            ),
          { stage: "extend" },
        );
      }),
  });
  return { plugin: { definition, settings: {}, dir: "early" }, answer: Deferred.await(answered) };
});
