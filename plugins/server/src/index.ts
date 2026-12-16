import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Hooks, KernelApi, Paths, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "./api.ts";
import { serve } from "./serve.ts";
import { makeToken } from "./token.ts";

export const server = Plugin.define(ServerApi, {
  requires: [KernelApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const dataDir = yield* Paths.data;
      const token = yield* makeToken;
      const listening = yield* Deferred.make<void, Effect.Error<ReturnType<typeof serve>>>();
      const serving = serve(token, dataDir).pipe(
        Effect.andThen(Deferred.succeed(listening, undefined)),
        Effect.andThen(Effect.never),
        Effect.scoped,
        Effect.onExit((exit) => Deferred.done(listening, exit)),
      );
      yield* Hooks.on(
        KernelApi.hooks.started,
        () => Effect.andThen(Effect.forkIn(serving, scope), Deferred.await(listening)),
        { stage: "extend" },
      );
    }),
});

export default server;
