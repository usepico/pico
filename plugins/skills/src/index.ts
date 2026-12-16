import * as Effect from "effect/Effect";
import { Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SkillsApi } from "./api.ts";
import { skillsPart } from "./model-text.ts";
import { scan, skillRoots, type Warned } from "./scan.ts";

export const skills = Plugin.define(SkillsApi, {
  setup: () =>
    Effect.gen(function* () {
      const user = yield* Paths.user;
      const homedir = yield* Paths.homedir;
      const warned: Warned = new Map();
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const roots = yield* skillRoots({ cwd: request.cwd, user, homedir });
            const listed = yield* scan(roots, warned);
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
