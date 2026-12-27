import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { TranscriptApi } from "@usepico/transcript/api";
import { TitlesApi } from "./api.ts";
import { sharedLists } from "./list.ts";

export const titles = Plugin.define(TitlesApi, {
  requires: [KernelApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const lists = yield* Deferred.make<Effect.Success<typeof sharedLists>>();
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(lists, yield* Scope.provide(sharedLists, scope));
          }),
        { stage: "init" },
      );
      return { list: { run: () => Deferred.await(lists) } };
    }),
});

export default titles;
