import * as Cause from "effect/Cause";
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
      const serving = Effect.scoped(Effect.andThen(serve(token, dataDir), Effect.never)).pipe(
        Effect.catchCause((cause) =>
          Cause.hasInterruptsOnly(cause)
            ? Effect.void
            : Effect.logError("pico/server stopped serving", cause),
        ),
      );
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(serving, scope)));
    }),
});

export default server;
