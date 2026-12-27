import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { CompletionApi } from "@usepico/completion/api";
import { Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { TitlesApi } from "./api.ts";
import { titling } from "./ask.ts";
import { sharedLists } from "./list.ts";
import { Settings } from "./settings.ts";

export const titles = Plugin.define(TitlesApi, {
  requires: [KernelApi, TranscriptApi, LoopApi, CompletionApi],
  settings: Settings,
  setup: (settings) =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      const { asking, stop } = titling(settings, scope);
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) => Effect.as(stop(deleted.session), deleted),
        {
          stage: "extend",
        },
      );
      const lists = yield* Deferred.make<Effect.Success<typeof sharedLists>>();
      yield* Hooks.on(
        KernelApi.hooks.started,
        () =>
          Effect.gen(function* () {
            yield* Deferred.succeed(lists, yield* Scope.provide(sharedLists, scope));
          }),
        { stage: "init" },
      );
      yield* Hooks.on(KernelApi.hooks.started, () => Effect.asVoid(Effect.forkIn(asking, scope)), {
        stage: "extend",
      });
      return { list: { run: () => Deferred.await(lists) } };
    }),
});

export default titles;
