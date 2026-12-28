import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { ActionFailed, Actions, Hooks, Plugin } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";
import { SessionsApi } from "@usepico/sessions/api";
import { TitlesApi } from "@usepico/titles/api";
import { ToolsApi } from "@usepico/tools/api";
import { SessionId } from "@usepico/transcript/api";
import { newUlid } from "@usepico/ulid";
import { SessionToolsApi } from "./api.ts";
import { sessionsGroup } from "./group.ts";
import { sendText, spawnText } from "./model-text.ts";

const warn = (child: SessionId, reason: string) =>
  Effect.logWarning(spawnText.titleNotSet(child, reason));

const titled = (child: SessionId, title: string) =>
  Effect.gen(function* () {
    const set = yield* Actions.find(TitlesApi.actions.set);
    if (Option.isNone(set)) return;
    const answer = yield* set.value({ session: child, title });
    if (answer._tag !== "Set") yield* warn(child, `pico/titles/set answered ${answer._tag}`);
  }).pipe(Effect.catchTag("ActionFailed", (failed) => warn(child, failed.message)));

export const sessionTools = Plugin.define(SessionToolsApi, {
  requires: [SessionsApi, ToolsApi],
  setup: () =>
    Effect.gen(function* () {
      yield* Hooks.on(
        ToolsApi.hooks.register,
        (groups) => Effect.succeed([...groups, sessionsGroup]),
        {
          stage: "extend",
        },
      );
      return {
        spawn: {
          run: ({ prompt, cwd, title, profile, model, session }) =>
            Effect.gen(function* () {
              const child = SessionId.make(yield* newUlid);
              if (profile !== undefined) {
                const assign = yield* Actions.find(ProfilesApi.actions.assign);
                if (Option.isNone(assign))
                  return { _tag: "ProfilesOff", text: spawnText.profilesOff(profile) } as const;
                const assigned = yield* assign.value({ session: child, profile });
                if (assigned._tag === "ProfileNotFound")
                  return {
                    ...assigned,
                    text: spawnText.profileNotFound(assigned.profile, assigned.known),
                  } as const;
              }
              const spawned = yield* Actions.call(SessionsApi.actions.spawn, {
                prompt,
                cwd,
                session,
                id: child,
                ...(model === undefined ? {} : { model }),
              });
              switch (spawned._tag) {
                case "CwdNotFound":
                  return {
                    _tag: "CwdNotFound",
                    cwd: spawned.cwd,
                    text: spawnText.cwdNotFound(spawned.cwd),
                  } as const;
                case "Spawned":
                  yield* titled(child, title);
                  return {
                    _tag: "Spawned",
                    session: child,
                    text: spawnText.started(child),
                  } as const;
                case "Exists":
                case "Deleted":
                  return yield* ActionFailed.failed(
                    `a new session id ${child} was ${spawned._tag === "Exists" ? "taken" : "deleted"}`,
                  );
              }
            }),
        },
        send: {
          run: ({ child, prompt, session }) =>
            Effect.gen(function* () {
              const sent = yield* Actions.call(SessionsApi.actions.send, {
                child,
                prompt,
                session,
              });
              switch (sent._tag) {
                case "Sent":
                  return { _tag: "Sent", text: sendText.sent(child) } as const;
                case "NotYourChild":
                  return {
                    _tag: "NotYourChild",
                    child: sent.child,
                    text: sendText.notYourChild(sent.child),
                  } as const;
                case "Deleted":
                  return {
                    _tag: "Deleted",
                    child: sent.child,
                    text: sendText.deleted(sent.child),
                  } as const;
              }
            }),
        },
      };
    }),
});

export default sessionTools;
