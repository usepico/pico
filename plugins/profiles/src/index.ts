import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Semaphore from "effect/Semaphore";
import { ActionFailed, Hooks, Paths, Plugin } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { SessionsApi } from "@usepico/sessions/api";
import { ToolsApi } from "@usepico/tools/api";
import type { SessionId } from "@usepico/transcript/api";
import { type Profile, ProfilesApi } from "./api.ts";
import { lateError, sharedWarning, undefinedNotice } from "./model-text.ts";
import { definedOf, namesOf, visibleUnder } from "./rules.ts";
import { type Held, openStore } from "./store.ts";

const defineWithin = Duration.seconds(3);

const noticePriority = 160;

interface Under {
  readonly defined: ReadonlyArray<Profile>;
  readonly missing: string | undefined;
}

type SessionTools = (typeof ToolsApi.hooks)["session-tools"]["value"]["Type"];

export const profiles = Plugin.define(ProfilesApi, {
  requires: [LoopApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      const store = yield* openStore(yield* Paths.data);
      const stored = yield* Effect.orDie(store.all);
      const assigned: Map<SessionId, Held> = stored;
      const writes = yield* Semaphore.make(1);
      // Hooks.run in a handler runs define under that handler's call, which may end before define does.
      const hooks = yield* Hooks;
      const collected = yield* hooks.run(ProfilesApi.hooks.define, [], { plugins: "all" }).pipe(
        Effect.map(definedOf),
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
      const withProfile = <A>(session: SessionId, value: A, change: (under: Under) => A) => {
        const held = assigned.get(session);
        if (held === undefined || namesOf(held).length === 0) return Effect.succeed(value);
        return Effect.map(collected, (profiles) => {
          const current = assigned.get(session);
          if (current === undefined) return value;
          const names = namesOf(current);
          return change({
            defined: names.flatMap((name) => profiles.get(name) ?? []),
            missing: names.find((name) => !profiles.has(name)),
          });
        });
      };
      yield* Hooks.on(
        LoopApi.hooks.plugins,
        (value) =>
          withProfile(value.session, value, ({ defined }) => {
            const off = defined.flatMap((profile) => profile.off ?? []);
            return { ...value, plugins: value.plugins.filter((plugin) => !off.includes(plugin)) };
          }),
        { stage: "filter" },
      );
      yield* Hooks.on(
        ToolsApi.hooks["session-tools"],
        (value) =>
          withProfile<SessionTools>(value.session, value, ({ defined, missing }) => ({
            ...value,
            groups: value.groups.map((group) => ({
              ...group,
              tools: group.tools.filter(
                ({ action }) => missing === undefined && visibleUnder(defined, action),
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
          withProfile(request.session, request, ({ missing }) => {
            if (missing === undefined) return request;
            return {
              ...request,
              system: [
                ...request.system,
                { priority: noticePriority, text: undefinedNotice(missing) },
              ],
            };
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
                  Effect.sync(() => {
                    assigned.delete(deleted.session);
                  }),
                ),
              ),
            ),
            deleted,
          ),
        { stage: "extend" },
      );
      yield* Hooks.on(
        SessionsApi.hooks.spawned,
        (spawned) =>
          Effect.as(
            writes.withPermit(
              Effect.uninterruptible(
                Effect.gen(function* () {
                  const { parent, child } = spawned;
                  const held = assigned.get(child);
                  const parentHeld = assigned.get(parent);
                  const limits = parentHeld === undefined ? [] : namesOf(parentHeld);
                  if (held === undefined && limits.length === 0) return;
                  yield* store.limit(child, limits);
                  assigned.set(child, { own: held?.own, limits });
                }).pipe(Effect.orDie),
              ),
            ),
            spawned,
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
                    Effect.sync(() => {
                      assigned.set(session, {
                        own: profile,
                        limits: assigned.get(session)?.limits ?? [],
                      });
                    }),
                  ),
                ),
              );
              return { _tag: "Assigned" } as const;
            }),
        },
        of: {
          run: ({ session }) =>
            Effect.sync(() => {
              const held = assigned.get(session);
              return held?.own ?? held?.limits[0] ?? null;
            }),
        },
      };
    }),
});

export default profiles;
