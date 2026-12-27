import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import baseFile from "./base.md" with { type: "text" };
import { promptText } from "./prompt-text.ts";

const BaseApi = Plugin.api("pico/base", {});

const baseText = promptText(baseFile);

const platform = `Platform: ${process.platform} ${process.arch}`;

export const base = Plugin.define(BaseApi, {
  setup: () =>
    Hooks.on(
      LoopApi.hooks.request,
      (request) =>
        Effect.succeed({
          ...request,
          system: [
            ...request.system,
            {
              priority: 100,
              text: `${baseText}\n\n# Environment\nWorking directory: ${request.cwd}\n${platform}`,
            },
          ],
        }),
      { stage: "extend" },
    ),
});

export default base;
