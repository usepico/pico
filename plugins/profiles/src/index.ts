import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import { ActionFailed, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Profile, ProfilesApi } from "./api.ts";
import {
  ignoredWarning,
  invalidNotice,
  invalidWarning,
  lateError,
  sharedWarning,
  undefinedNotice,
} from "./model-text.ts";
import { definedOf, visible } from "./rules.ts";
import { readSettings, Settings } from "./settings.ts";
import { openStore } from "./store.ts";

const defineWithin = Duration.seconds(3);

const noticePriority = 160;

type SessionTools = (typeof ToolsApi.hooks)["session-tools"]["value"]["Type"];

export const profiles = Plugin.define(ProfilesApi, {
  requires: [LoopApi, ToolsApi],
  settings: Settings,
  setup: (settings) =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const assigned: Map<SessionId, string> = yield* Effect.orDie(store.all);
      const writes = yield* Semaphore.make(1);
      const { profiles: own, invalid, ignored } = readSettings(settings);
      yield* Effect.forEach(
        [
          ...[...invalid].map(([profile, reason]) => invalidWarning(profile, reason)),
          ...ignored.map(ignoredWarning),
        ],
        (warning) => Effect.logWarning(warning),
        { discard: true },
      );
      yield* Hooks.on(ProfilesApi.hooks.define, (all) => Effect.succeed([...all, ...own]), {
        stage: "extend",
      });
      // Hooks.run in a handler runs define under that handler's call, which may end before define does.
      const hooks = yield* Hooks;
      const collected = yield* hooks.run(ProfilesApi.hooks.define, [], { plugins: "all" }).pipe(
        Effect.map((all) => definedOf(all, invalid)),
        Effect.tap(({ shared }) =>
          Effect.forEach(shared, (name) => Effect.logWarning(sharedWarning(name)), {
            discard: true,
          }),
        ),
        Effect.map(({ profiles }) => profiles),
        Effect.timeoutOrElse({
          duration: defineWithin,
          orElse: () =>
            Effect.fail(ActionFailed.failed(lateError(Duration.toSeconds(defineWithin)))),
        }),
        Effect.cachedWithTTL((exit) => (Exit.isSuccess(exit) ? Duration.infinity : Duration.zero)),
      );
      // The session may be assigned another profile, or deleted, while the profiles arrive.
      const withProfile = <A>(
        session: SessionId,
        value: A,
        change: (name: string, profile: Profile | undefined) => A,
      ) => {
        if (!assigned.has(session)) return Effect.succeed(value);
        return Effect.map(collected, (profiles) => {
          const name = assigned.get(session);
          return name === undefined ? value : change(name, profiles.get(name));
        });
      };
      yield* Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          withProfile(value.session, value, (_name, profile) => {
            const off = profile?.off ?? [];
            return { ...value, plugins: value.plugins.filter((plugin) => !off.includes(plugin)) };
          }),
        { stage: "filter" },
      );
      yield* Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) =>
          withProfile<SessionTools>(value.session, value, (_name, profile) => ({
            ...value,
            groups: value.groups.map((group) => ({
              ...group,
              tools: group.tools.filter(
                ({ action }) => profile !== undefined && visible(profile, action),
              ),
            })),
          })).pipe(
            Effect.catchCause(() => {
              const { session, cwd, plugins } = value;
              return Effect.succeed({ session, cwd, plugins, groups: [] });
            }),
          ),
        { stage: "filter" },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) =>
          withProfile(request.session, request, (name, profile) => {
            if (profile !== undefined) return request;
            const reason = invalid.get(name);
            const text = reason === undefined ? undefinedNotice(name) : invalidNotice(name, reason);
            return { ...request, system: [...request.system, { priority: noticePriority, text }] };
          }),
        { stage: "extend" },
      );
      yield* Hooks.on(
        LoopApi.hooks.deleted,
        (deleted) =>
          Effect.as(
            writes.withPermit(
              Effect.uninterruptible(
                Effect.andThen(
                  Effect.orDie(store.unassign(deleted.session)),
                  Effect.sync(() => assigned.delete(deleted.session)),
                ),
              ),
            ),
            deleted,
          ),
        { stage: "extend" },
      );
      return {
        assign: {
          run: ({ session, profile }) =>
            Effect.gen(function* () {
              const profiles = yield* collected;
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
