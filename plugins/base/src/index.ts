import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import baseFile from "./base.md" with { type: "text" };
import { promptText } from "./prompt-text.ts";

const BaseApi = Plugin.api("pico/base", {});

const baseText = promptText(baseFile);

const Settings = Schema.Struct({
  cwd: Schema.optionalKey(Schema.Boolean),
  os: Schema.optionalKey(Schema.Boolean),
});

export const base = Plugin.define(BaseApi, {
  settings: Settings,
  setup: (settings) => {
    const platform = settings.os === false ? [] : [`Platform: ${process.platform} ${process.arch}`];
    const partIn = (cwd: string) => {
      const lines = [...(settings.cwd === false ? [] : [`Working directory: ${cwd}`]), ...platform];
      return lines.length === 0 ? baseText : `${baseText}\n\n# Environment\n${lines.join("\n")}`;
    };
    return Hooks.on(
      LoopApi.hooks.request,
      (request) =>
        Effect.succeed({
          ...request,
          system: [...request.system, { priority: 100, text: partIn(request.cwd) }],
        }),
      { stage: "extend" },
    );
  },
});

export default base;
