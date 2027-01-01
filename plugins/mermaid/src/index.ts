import * as Effect from "effect/Effect";
import { CompletionApi } from "@usepico/completion/api";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import { ModelsApi } from "@usepico/models/api";
import { Setting, SettingsApi } from "@usepico/settings/api";
import { repairReply, repairTimeout } from "./reply.ts";
import { isRoot } from "./root.ts";
import { diagramModel } from "./settings.ts";
import { diagramsPrompt, diagramsPromptPriority } from "./text.ts";

const MermaidApi = Plugin.api("pico/mermaid", {});

export const mermaid = Plugin.define(MermaidApi, {
  requires: [MermaidUiApi, MarkdownUiApi, LoopApi, CompletionApi, ModelsApi, SettingsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Setting.define(diagramModel);
      yield* Setting.check(diagramModel, (model) =>
        model === null
          ? Effect.succeed(null)
          : Actions.call(ModelsApi.actions.check, { model }).pipe(
              Effect.as(null),
              Effect.catchTag("ActionFailed", (error) => Effect.succeed(error.message)),
            ),
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.map(isRoot(request.session), (root) =>
            root
              ? {
                  ...request,
                  system: [
                    ...request.system,
                    { priority: diagramsPromptPriority, text: diagramsPrompt },
                  ],
                }
              : request,
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(LoopApi.hooks.reply, repairReply, { stage: "init", timeout: repairTimeout });
    }),
});

export default mermaid;
