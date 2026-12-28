import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { SettingsApi } from "@usepico/settings/api";
import { ToolsApi } from "@usepico/tools/api";
import { SettingsToolsApi } from "./api.ts";
import { settingsGroup } from "./group.ts";
import { listText, nothingToSave, refusedText, savedText } from "./model-text.ts";

const listed = Actions.call(SettingsApi.actions.list, {});

export const settingsTools = Plugin.define(SettingsToolsApi, {
  requires: [SettingsApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, settingsGroup]),
        { stage: "extend" },
      );
      return {
        list: {
          run: () =>
            Effect.gen(function* () {
              const [rows, secrets] = yield* Effect.all(
                [listed, Effect.option(Actions.call(SettingsApi.actions.secrets, {}))],
                { concurrency: 2 },
              );
              return { text: listText(rows, Option.getOrNull(secrets)) };
            }),
        },
        save: {
          run: ({ set = {}, reset = [] }) =>
            Effect.gen(function* () {
              const setKeys = Object.keys(set);
              if (setKeys.length === 0 && reset.length === 0)
                return yield* ActionFailed.failed(nothingToSave);
              const saved = yield* Actions.call(SettingsApi.actions.save, { set, reset });
              if (saved._tag === "Refused")
                return yield* ActionFailed.failed(refusedText(saved.problems));
              const restart = yield* listed.pipe(
                Effect.map((rows) =>
                  rows
                    .filter(
                      ({ key, needsRestart }) =>
                        needsRestart && (setKeys.includes(key) || reset.includes(key)),
                    )
                    .map(({ key }) => key),
                ),
                Effect.catchCause(() => Effect.succeed(null)),
              );
              return { text: savedText(setKeys, reset, restart) };
            }),
        },
      };
    }),
});

export default settingsTools;
