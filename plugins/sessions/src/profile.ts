import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import { Actions } from "@usepico/kernel-api";
import { ProfilesApi } from "@usepico/profiles/api";
import type { SessionId } from "@usepico/transcript/api";
import { spawnText } from "./model-text.ts";

export const childProfile = (parent: SessionId, child: SessionId, profile: string | undefined) =>
  Effect.gen(function* () {
    const assign = yield* Actions.find(ProfilesApi.actions.assign);
    const given =
      profile === undefined
        ? yield* Effect.flatMap(Actions.find(ProfilesApi.actions.of), (of) =>
            Option.isNone(of) ? Effect.succeed(null) : of.value({ session: parent }),
          )
        : profile;
    if (given === null) return undefined;
    if (Option.isNone(assign))
      return profile === undefined
        ? undefined
        : ({ _tag: "ProfilesOff", text: spawnText.profilesOff(given) } as const);
    const answer = yield* assign.value({ session: child, profile: given });
    return answer._tag === "Assigned"
      ? undefined
      : ({
          ...answer,
          text: spawnText.profileNotFound(answer.profile, answer.known),
        } as const);
  });
