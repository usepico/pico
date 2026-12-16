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
        "Assign a profile to a session: from then on its model sees only the tools the profile allows. Assigning again replaces the session's profile. Answers Assigned, or ProfileNotFound with known, the names of the profiles defined now, when no profile named profile is defined; the session then keeps the profile it had. The session need not exist yet.",
      input: Schema.Struct({ session: SessionId, profile: Schema.String }),
      output: Schema.Union([Assigned, ProfileNotFound]),
    }),
    of: Action.query({
      description:
        "Answer the name of the profile assigned to the session, or null when it has none. The name is answered even when no profile of that name is defined now; such a session's model sees no tools.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.String),
    }),
  },
  hooks: {
    define: Hook.define({
      description:
        "Collects the profiles a session can be assigned with assign. The value is a list of profiles, each a name and optionally allow and deny, lists of patterns. A pattern is an action name, such as pico/files/read, or a plugin name and /*, such as pico/shell/*, which matches every action of that plugin. The model of a session with a profile sees, of the tools pico/tools exposes, only those whose action matches a pattern in allow, when allow is set, and none whose action matches a pattern in deny; allow = [] leaves no tools, and a profile with neither leaves every tool. Extend handlers append profiles of their own, each named after its plugin, such as acme/reviewer. pico/profiles itself appends the profiles pico.toml defines, whose names have no /. pico/profiles runs the hook each time it needs the profiles, so the profiles of a plugin that is off are not defined. Every profile whose name another profile also has is not defined, and pico/profiles logs a warning. When the hook does not finish within 3 seconds, no profile is defined. A session whose profile is not defined sees no tools, and its model is told so.",
      value: Schema.Array(Profile),
      onFailure: "skip",
    }),
  },
});
