import * as Config from "effect/Config";
import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { SkillsApi } from "./api.ts";
import { skillsPart } from "./model-text.ts";
import { scan, skillRoots, type Warned } from "./scan.ts";

export interface SkillsOptions {
  readonly home?: string;
  readonly userSkills?: string;
}

// TODO: when kernel-api tells a plugin where <home>/user is, list <home>/user/skills here.
const userSkillsDir = (options: SkillsOptions) => Effect.succeed(options.userSkills);

export const skillsPlugin = (options: SkillsOptions = {}) =>
  Plugin.define(SkillsApi, {
    setup: () =>
      Effect.gen(function* () {
        const home = options.home ?? (yield* Config.String("HOME"));
        const userSkills = yield* userSkillsDir(options);
        const warned: Warned = new Map();
        yield* Hooks.on(LoopApi.hooks.request, (request) =>
          Effect.gen(function* () {
            const roots = yield* skillRoots({ cwd: request.cwd, home, userSkills });
            const skills = yield* scan(roots, warned);
            return skills.length === 0
              ? request
              : { ...request, system: [...request.system, skillsPart(skills)] };
          }),
        );
      }),
  });

export default skillsPlugin();
