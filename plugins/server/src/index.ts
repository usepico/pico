import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { ActionFailed, Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "./api.ts";
import { serve } from "./serve.ts";
import { makeTickets } from "./tickets.ts";

export const server = Plugin.define(ServerApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const dataDir = yield* Paths.data;
      const listening = yield* Deferred.make<number, Effect.Error<ReturnType<typeof serve>>>();
      const tickets = yield* makeTickets;
      const serving = serve(dataDir, tickets).pipe(
        Effect.flatMap((port) => Deferred.succeed(listening, port)),
        Effect.andThen(Effect.never),
        Effect.scoped,
        Effect.onExit((exit) => Deferred.done(listening, exit)),
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.andThen(Effect.forkIn(serving, scope), Effect.asVoid(Deferred.await(listening))),
        { stage: "extend" },
      );
      return {
        ticket: {
          run: () =>
            Effect.gen(function* () {
              const port = yield* Deferred.await(listening).pipe(
                Effect.mapError(() =>
                  ActionFailed.failed("pico/server could not start to listen; pico's log says why"),
                ),
              );
              return { url: `ws://127.0.0.1:${port}/rpc?ticket=${yield* tickets.issue}` };
            }),
        },
      };
    }),
});

export default server;
