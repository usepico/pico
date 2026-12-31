import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import {
  Actions,
  Hooks,
  Kernel,
  KernelApi,
  Paths,
  type PluginName,
  Plugin,
} from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { MentionsApi } from "@usepico/mentions/api";
import { type SessionId, TranscriptApi } from "@usepico/transcript/api";
import { absolute } from "./absolute.ts";
import { SkillsApi, skillMention } from "./api.ts";
import { skillsPart } from "./model-text.ts";
import { scan, skillRoots, warnOnce, type Warned } from "./scan.ts";

const rootsCap = Duration.seconds(5);

export const skills = Plugin.define(SkillsApi, {
  requires: [KernelApi, LoopApi, TranscriptApi],
  setup: () =>
    Effect.gen(function* () {
      const user = yield* Paths.user;
      const homedir = yield* Paths.homedir;
      const warned: Warned = new Map();
      const rootsOf = (plugin: PluginName) =>
        Hooks.run(SkillsApi.hooks.roots, [], { plugins: [plugin] }).pipe(
          Effect.timeoutOption(rootsCap),
          Effect.flatMap((folders) =>
            Option.isSome(folders)
              ? Effect.succeed(folders.value.map((folder) => ({ plugin, folder })))
              : Effect.as(
                  warnOnce(
                    warned,
                    `roots ${plugin}`,
                    `the skills of ${plugin} are left out: its pico/skills/roots handlers did not return within ${Duration.format(rootsCap)}`,
                  ),
                  [],
                ),
          ),
        );
      const skillsOf = (cwd: string | undefined, plugins: ReadonlyArray<PluginName>) =>
        Effect.gen(function* () {
          const roots = yield* skillRoots({ cwd, user, homedir });
          const handed = (yield* Effect.forEach(plugins, rootsOf, {
            concurrency: "unbounded",
          })).flat();
          return yield* scan(roots, handed, warned);
        });
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          Effect.gen(function* () {
            const listed = yield* skillsOf(request.cwd, request.plugins);
            return listed.length === 0
              ? request
              : {
                  ...request,
                  system: [...request.system, { priority: 200, text: skillsPart(listed) }],
                };
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        MentionsApi.hooks.expand,
        (items) =>
          Effect.succeed(
            items.map((item) =>
              item.type === skillMention && absolute.test(item.id)
                ? { ...item, text: item.id }
                : item,
            ),
          ),
        { stage: "extend" },
      );
      return {
        list: {
          run: ({ session }: { readonly session: SessionId }) =>
            Effect.gen(function* () {
              const found = yield* Actions.call(TranscriptApi.actions.session, { session });
              const plugins =
                found === null
                  ? yield* Kernel.plugins
                  : yield* Actions.call(LoopApi.actions["plugins-on"], { session });
              const listed = yield* skillsOf(found?.cwd, plugins);
              return listed.map(({ name, description, path }) => ({ name, description, path }));
            }),
        },
      };
    }),
});

export default skills;
