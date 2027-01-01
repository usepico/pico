import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { MermaidUiApi } from "@usepico/mermaid-ui/api";
import { SessionsApi } from "@usepico/sessions/api";
import { diagramsPrompt, diagramsPromptPriority } from "./text.ts";

const MermaidApi = Plugin.api("pico/mermaid", {});

export const mermaid = Plugin.define(MermaidApi, {
  requires: [MermaidUiApi],
  setup: () =>
    Hooks.on(
      LoopApi.hooks.request,
      (request) =>
        Effect.gen(function* () {
          const parent = yield* Actions.find(SessionsApi.actions.parent);
          const child = Option.isNone(parent)
            ? false
            : yield* parent.value({ session: request.session }).pipe(
                Effect.map((found) => found !== null),
                Effect.catchCause(() => Effect.succeed(true)),
              );
          return child
            ? request
            : {
                ...request,
                system: [
                  ...request.system,
                  { priority: diagramsPromptPriority, text: diagramsPrompt },
                ],
              };
        }),
      { stage: "extend" },
    ),
});

export default mermaid;
