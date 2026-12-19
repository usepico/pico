import * as Schema from "effect/Schema";
import { Action, ActionName, Hook, Plugin, PluginName } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";

const isAction = Schema.is(ActionName);
const isPlugin = Schema.is(PluginName);

export const Pattern = Schema.String.check(
  Schema.makeFilter(
    (pattern: string) =>
      isAction(pattern) || (pattern.endsWith("/*") && isPlugin(pattern.slice(0, -2))),
    {
      expected:
        "an action name such as pico/files/read, or a plugin name and /* such as pico/shell/*",
    },
  ),
);
export type Pattern = typeof Pattern.Type;

export const Rules = Schema.Struct({
  allow: Schema.optionalKey(Schema.Array(Pattern)),
  deny: Schema.optionalKey(Schema.Array(Pattern)),
});
export type Rules = typeof Rules.Type;

export const Profile = Schema.Struct({ name: Schema.NonEmptyString, ...Rules.fields });
export type Profile = typeof Profile.Type;

const Assigned = Schema.TaggedStruct("Assigned", {});
const ProfileNotFound = Schema.TaggedStruct("ProfileNotFound", {
  profile: Schema.String,
  known: Schema.Array(Schema.String),
});

export const ProfilesApi = Plugin.api("pico/profiles", {
  actions: {
    assign: Action.command({
      description:
        "Assign a profile to a session, replacing any it had: from then on its model sees only the tools the profile allows. The session need not exist yet. Answers ProfileNotFound with known, the names of the profiles defined now, when no profile has that name; the session keeps its profile.",
      input: Schema.Struct({ session: SessionId, profile: Schema.String }),
      output: Schema.Union([Assigned, ProfileNotFound]),
    }),
    of: Action.query({
      description:
        "Answer the name of the session's profile, or null when it has none. The name may be one no profile has now; that session's model sees no tools.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.String),
    }),
  },
  hooks: {
    define: Hook.define({
      description:
        "Runs each time pico/profiles needs the profiles, so a plugin that is off defines none. A session's model sees, of the tools pico/tools exposes, those whose action matches a pattern in allow, when allow is set, and none in deny. A pattern is an action name, such as pico/files/read, or a plugin name and /*, such as pico/shell/*, which matches every action of that plugin; allow = [] leaves no tools. Extend handlers append profiles named after their plugin, such as acme/reviewer; the profiles pico.toml defines have names without /. A name two profiles share defines neither. When the hook does not finish within 3 seconds, no profile is defined; a session whose profile is not defined sees no tools.",
      value: Schema.Array(Profile),
      onFailure: "skip",
    }),
  },
});
