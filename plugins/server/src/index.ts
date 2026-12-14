import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Hooks, KernelApi, Plugin, PluginData } from "@pico/kernel-api";
import { ServerApi } from "./api.ts";
import { serve } from "./serve.ts";
import { makeToken } from "./token.ts";

export const server = Plugin.define(ServerApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const dataDir = yield* PluginData.dir;
      const token = yield* makeToken;
      const listening = yield* Deferred.make<void>();
      const serving = Effect.scoped(
        serve(token, dataDir).pipe(
          Effect.andThen(Deferred.succeed(listening, undefined)),
          Effect.andThen(Effect.never),
        ),
      ).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logError("pico/server stopped serving", cause),
        ),
        Effect.ensuring(Deferred.succeed(listening, undefined)),
      );
      yield* Hooks.on(KernelApi.hooks.started, () =>
        Effect.andThen(Effect.forkIn(serving, scope), Deferred.await(listening)),
      );
    }),
});

export default server;
