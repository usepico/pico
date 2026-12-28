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
import { newTitle } from "./entry.ts";
import { titleLength } from "./prompt.ts";
import { titleModel } from "./settings.ts";
import { bounded } from "./title.ts";

const lineBreaks = /\s*(?:\r\n|[\n\r\u2028\u2029])\s*/gu;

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
      return {
        list: { run: () => Deferred.await(lists) },
        set: {
          run: ({ session, title }) =>
            Effect.gen(function* () {
              const stored = bounded(title.trim().replace(lineBreaks, " "), titleLength).trimEnd();
              const written = yield* Actions.call(TranscriptApi.actions.write, {
                session,
                entries: [newTitle(stored)],
              });
              switch (written._tag) {
                case "Written":
                  return { _tag: "Set", title: stored } as const;
                case "Duplicate":
                  return { _tag: "AlreadyTitled" } as const;
                case "NoSession":
                  return { _tag: "NoSession" } as const;
                case "Conflict":
                  return yield* Effect.die("a write without expect answered Conflict");
              }
            }),
        },
      };
    }),
});

export default titles;
