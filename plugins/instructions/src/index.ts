import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { blockOf, projectBudget } from "./block.ts";
import { foundFiles } from "./found.ts";

const InstructionsApi = Plugin.api("pico/instructions", {});

export interface InstructionsOptions {
  readonly userFile?: string;
  readonly home?: string;
}

// TODO: answer Paths.user + "/AGENTS.md" once kernel-api's PluginData becomes Paths with a user field.
const userFileOf = (options: InstructionsOptions): string | undefined => options.userFile;

// TODO: answer Paths.homedir once kernel-api's PluginData becomes Paths with a homedir field.
const homeOf = (options: InstructionsOptions) =>
  options.home === undefined ? Config.String("HOME") : Effect.succeed(options.home);

export const instructionsPlugin = (options: InstructionsOptions = {}) =>
  Plugin.define(InstructionsApi, {
    setup: () =>
      Effect.gen(function* () {
        const places = { home: yield* homeOf(options), userFile: userFileOf(options) };
        const warned = new Set<string>();
        const warn = (warning: string) =>
          Effect.suspend(() => {
            if (warned.has(warning)) return Effect.void;
            warned.add(warning);
            return Effect.logWarning(warning);
          });
        yield* Hooks.on(
          LoopApi.hooks.request,
          (request) =>
            Effect.gen(function* () {
              const { user, project } = yield* foundFiles(places, request.cwd, warn);
              const { part, cuts } = blockOf(user, project);
              yield* Effect.forEach(
                cuts,
                ({ path, kept, size }) =>
                  warn(
                    `loaded only ${kept} of ${size} characters of '${path}' under the ${projectBudget}-character budget for project instructions`,
                  ),
                { discard: true },
              );
              return part === undefined
                ? request
                : { ...request, system: [...request.system, part] };
            }),
          { after: "*" },
        );
      }),
  });

export default instructionsPlugin();
