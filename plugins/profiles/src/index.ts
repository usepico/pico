import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Semaphore from "effect/Semaphore";
import { Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Profile, ProfilesApi } from "./api.ts";
import { lateWarning, sharedWarning, undefinedNotice } from "./model-text.ts";
import { definedOf, visible } from "./rules.ts";
import { Settings } from "./settings.ts";
import { openStore } from "./store.ts";

// The filter must return before the kernel's timeout for it, which would skip it and show every tool.
const defineWithin = Duration.seconds(3);
const filterTimeout = Duration.seconds(5);

const noticePriority = 160;

const none: ReadonlyMap<string, Profile> = new Map();

export const profiles = Plugin.define(ProfilesApi, {
  requires: [LoopApi, ToolsApi],
  settings: Settings,
  setup: (settings) =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const assigned: Map<SessionId, string> = yield* Effect.orDie(store.all);
      const writes = yield* Semaphore.make(1);
      const warned = new Set<string>();
      const own: ReadonlyArray<Profile> = Object.entries(settings.profiles ?? {}).map(
        ([name, rules]) => ({ name, ...rules }),
      );
      yield* Hooks.on(ProfilesApi.hooks.define, (all) => Effect.succeed([...all, ...own]), {
        stage: "extend",
      });
      const defined: Effect.Effect<ReadonlyMap<string, Profile>, never, Hooks> = Hooks.run(
        ProfilesApi.hooks.define,
        [],
      ).pipe(
        Effect.map(definedOf),
        Effect.tap(({ shared }) =>
          Effect.forEach(
            shared.filter((name) => !warned.has(name)),
            (name) =>
              Effect.andThen(
                Effect.sync(() => warned.add(name)),
                Effect.logWarning(sharedWarning(name)),
              ),
            { discard: true },
          ),
        ),
        Effect.timeoutOption(defineWithin),
        Effect.flatMap(
          Option.match({
            onNone: () =>
              Effect.as(Effect.logWarning(lateWarning(Duration.toSeconds(defineWithin))), none),
            onSome: ({ profiles }) => Effect.succeed(profiles),
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.as(
            Effect.logWarning(
              "pico/profiles could not collect the profiles, so it defines none this time",
              cause,
            ),
            none,
          ),
        ),
      );
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => {
          const name = assigned.get(exposed.session);
          if (name === undefined) return Effect.succeed(exposed);
          return Effect.map(defined, (profiles) => {
            const profile = profiles.get(name);
            return {
              ...exposed,
              groups: exposed.groups.map((group) => ({
                ...group,
                tools: group.tools.filter(
                  ({ action }) => profile !== undefined && visible(profile, action),
                ),
              })),
            };
          });
        },
        { stage: "filter", timeout: filterTimeout },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => {
          const name = assigned.get(request.session);
          if (name === undefined) return Effect.succeed(request);
          return Effect.map(defined, (profiles) =>
            profiles.has(name)
              ? request
              : {
                  ...request,
                  system: [
                    ...request.system,
                    { priority: noticePriority, text: undefinedNotice(name) },
                  ],
                },
          );
        },
        { stage: "extend" },
      );
      return {
        assign: {
          run: ({ session, profile }) =>
            Effect.gen(function* () {
              const profiles = yield* defined;
              if (!profiles.has(profile))
                return {
                  _tag: "ProfileNotFound",
                  profile,
                  known: [...profiles.keys()].toSorted(),
                } as const;
              yield* writes.withPermit(
                Effect.uninterruptible(
                  Effect.andThen(
                    Effect.orDie(store.assign(session, profile)),
                    Effect.sync(() => assigned.set(session, profile)),
                  ),
                ),
              );
              return { _tag: "Assigned" } as const;
            }),
        },
        of: { run: ({ session }) => Effect.sync(() => assigned.get(session) ?? null) },
      };
    }),
});

export default profiles;
