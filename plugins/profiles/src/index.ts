import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Semaphore from "effect/Semaphore";
import { type ActionName, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Profile, ProfilesApi } from "./api.ts";
import { lateError, sharedWarning, undefinedNotice } from "./model-text.ts";
import { definedOf, visible } from "./rules.ts";
import { Settings } from "./settings.ts";
import { openStore } from "./store.ts";

// The filter must return before the kernel's timeout for it, which would skip it and show every tool.
const defineWithin = Duration.seconds(3);
const filterTimeout = Duration.seconds(5);

const noticePriority = 160;

const none: ReadonlyMap<string, Profile> = new Map();

type Exposed = typeof ToolsApi.hooks.expose.value.Type;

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
      const collected = Hooks.run(ProfilesApi.hooks.define, [], { plugins: "all" }).pipe(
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
        Effect.map(({ profiles }) => profiles),
        Effect.timeoutOrElse({
          duration: defineWithin,
          orElse: () => Effect.fail(lateError(Duration.toSeconds(defineWithin))),
        }),
      );
      const defined = collected.pipe(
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
      // assign may replace the session's profile while the profiles arrive, so the name is read after.
      const assignedNow = <E>(
        arriving: Effect.Effect<ReadonlyMap<string, Profile>, E, Hooks>,
        session: SessionId,
      ) =>
        Effect.map(arriving, (profiles) => {
          const name = assigned.get(session);
          return { name, profile: name === undefined ? undefined : profiles.get(name) };
        });
      yield* Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          assigned.has(value.session)
            ? Effect.map(assignedNow(collected, value.session), ({ profile }) => ({
                ...value,
                plugins: value.plugins.filter((plugin) => !(profile?.off ?? []).includes(plugin)),
              }))
            : Effect.succeed(value),
        { stage: "filter" },
      );
      yield* Hooks.on(
        ToolsApi.hooks.expose,
        (exposed) => {
          if (!assigned.has(exposed.session)) return Effect.succeed(exposed);
          const kept = (keep: (action: ActionName) => boolean): Exposed => ({
            ...exposed,
            groups: exposed.groups.map((group) => ({
              ...group,
              tools: group.tools.filter(({ action }) => keep(action)),
            })),
          });
          return assignedNow(defined, exposed.session).pipe(
            Effect.map(({ profile }) =>
              kept((action) => profile !== undefined && visible(profile, action)),
            ),
            Effect.catchCause(() => {
              const { session, cwd, plugins } = exposed;
              return Effect.succeed({ session, cwd, plugins, groups: [] });
            }),
          );
        },
        { stage: "filter", timeout: filterTimeout },
      );
      yield* Hooks.on(
        LoopApi.hooks.request,
        (request) => {
          if (!assigned.has(request.session)) return Effect.succeed(request);
          return Effect.map(assignedNow(defined, request.session), ({ name, profile }) =>
            name === undefined || profile !== undefined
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
