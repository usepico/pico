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

const profilesName = "pico/profiles";

const Switchable = PluginName.check(
  Schema.makeFilter((plugin) => plugin !== profilesName, {
    expected: `a plugin name other than ${profilesName}, which enforces allow and deny`,
  }),
);

export const Rules = Schema.Struct({
  allow: Schema.optionalKey(Schema.Array(Pattern)),
  deny: Schema.optionalKey(Schema.Array(Pattern)),
  off: Schema.optionalKey(Schema.Array(Switchable)),
});
export type Rules = typeof Rules.Type;

export const Profile = Schema.Struct({ name: Schema.NonEmptyString, ...Rules.fields });
export type Profile = typeof Profile.Type;

const Assigned = Schema.TaggedStruct("Assigned", {});
const ProfileNotFound = Schema.TaggedStruct("ProfileNotFound", {
  profile: Schema.String,
  known: Schema.Array(Schema.String),
});

export const ProfilesApi = Plugin.api(profilesName, {
  actions: {
    assign: Action.command({
      description:
        "Assign a profile to a session, replacing any it had: from its next model request and tool call on, its model sees only the tools the profile allows, and the plugins in the profile's off are off for it. The session need not exist yet. Answers ProfileNotFound with known, the names of the profiles defined now, when no profile has that name; the session keeps its profile.",
      input: Schema.Struct({ session: SessionId, profile: Schema.String }),
      output: Schema.Union([Assigned, ProfileNotFound]),
    }),
    of: Action.query({
      description:
        "Answer the name of the session's profile, or null when it has none. The name may be one no profile has now; that session's model then sees no tools, and no plugin is off for it.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.String),
    }),
  },
  hooks: {
    define: Hook.define({
      description:
        "Runs each time pico/profiles needs the profiles, so a plugin pico.toml turns off defines none. A session's model sees, of the tools pico/tools exposes, those whose action matches a pattern in allow, when allow is set, and none whose action matches a pattern in deny or belongs to a plugin in off. A pattern is an action name, such as pico/files/read, or a plugin name and /*, such as pico/shell/*, which matches every action of that plugin; allow = [] leaves no tools. The plugins named in off are off for the session: pico/profiles takes them out of the list pico/loop/plugins-on answers, so none of their handlers of pico/loop's request, reply and tool-call hooks, of pico/tools/expose and of pico/files/readers runs for it: with pico/fetch in off, the session's read takes no URL. Their handlers of a hook that runs for every plugin, such as pico/loop/archived and pico/loop/deleted, still run, and their actions still answer; pico/profiles itself cannot be off. Extend handlers append profiles named after their plugin, such as acme/reviewer; the profiles pico.toml defines have names without /. A name two profiles share defines neither. A session whose profile is not defined sees no tools. When the hook does not finish within 3 seconds, no profile is defined for that once, and pico/loop/plugins-on fails for a session with a profile, since pico/profiles cannot tell which plugins are off for it: its run ends Failed, and a read for it fails. A handler that reads a file calls pico/files/read without a session, since a read for a session with a profile runs this hook again.",
      value: Schema.Array(Profile),
      onFailure: "skip",
    }),
  },
});
