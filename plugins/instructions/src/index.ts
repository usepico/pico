import * as Effect from "effect/Effect";
import { Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { blockOf, projectBudget } from "./block.ts";
import { foundFiles } from "./found.ts";

const InstructionsApi = Plugin.api("pico/instructions", {});

const userFile = Effect.map(Paths.user, (user) => `${user}/AGENTS.md`);

export const instructions = Plugin.define(InstructionsApi, {
  setup: () =>
    Effect.gen(function* () {
      const places = { home: yield* Paths.homedir, userFile: yield* userFile };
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
              : { ...request, system: [...request.system, { priority: 400, text: part }] };
          }),
        { stage: "extend" },
      );
    }),
});

export default instructions; // throwaway
