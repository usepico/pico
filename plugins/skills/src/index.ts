import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Hooks, Paths, type PluginName, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SkillsApi } from "./api.ts";
import { skillsPart } from "./model-text.ts";
import { scan, skillRoots, type Warned } from "./scan.ts";

const rootsCap = Duration.seconds(5);

export const skills = Plugin.define(SkillsApi, {
  setup: () =>
    Effect.gen(function* () {
      const user = yield* Paths.user;
      const homedir = yield* Paths.homedir;
      const warned: Warned = new Map();
      const warn = (key: string, text: string) =>
        Effect.suspend(() => {
          if (warned.get(key) === text) return Effect.void;
          warned.set(key, text);
          return Effect.logWarning(text);
        });
      const rootsOf = (plugin: PluginName) =>
        Hooks.run(SkillsApi.hooks.roots, [], { plugins: [plugin] }).pipe(
          Effect.timeoutOption(rootsCap),
          Effect.flatMap((folders) =>
            Option.isSome(folders)
              ? Effect.succeed(folders.value.map((folder) => ({ plugin, folder })))
              : Effect.as(
                  warn(
                    `roots ${plugin}`,
                    `the skills of ${plugin} are left out: its pico/skills/roots handlers did not return within ${Duration.format(rootsCap)}`,
                  ),
                  [],
                ),
          ),
        );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const roots = yield* skillRoots({ cwd: request.cwd, user, homedir });
            const handed = (yield* Effect.forEach(request.plugins, rootsOf, {
              concurrency: "unbounded",
            })).flat();
            const listed = yield* scan(roots, handed, warned);
            return listed.length === 0
              ? request
              : {
                  ...request,
                  system: [...request.system, { priority: 200, text: skillsPart(listed) }],
                };
          }),
        { stage: "extend" },
      );
    }),
});

export default skills;
