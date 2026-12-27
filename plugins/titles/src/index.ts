import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Scope from "effect/Scope";
import { CompletionApi } from "@usepico/completion/api";
import { Actions, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ModelsApi } from "@usepico/models/api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { TranscriptApi } from "@usepico/transcript/api";
import { TitlesApi } from "./api.ts";
import { titling } from "./ask.ts";
import { sharedLists } from "./list.ts";
import { titleModel } from "./settings.ts";

export const titles = Plugin.define(TitlesApi, {
  requires: [KernelApi, TranscriptApi, LoopApi, CompletionApi, ModelsApi, SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      const scope = yield* Scope.Scope;
      yield* Setting.define(titleModel);
      yield* Setting.check(titleModel, (model) =>
        model === null
          ? Effect.succeed(null)
          : Actions.call(ModelsApi.actions.check, { model }).pipe(
              Effect.as(null),
              Effect.catchTag("ActionFailed", (error) => Effect.succeed(error.message)),
            ),
      );
      const { asking, stop } = titling(scope);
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
