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
    assign: Action.define({
      description:
        "Assign a profile to a session, replacing the one it was assigned before: from its next model request and tool call on, its model sees only the tools the profile allows, and the plugins in the profile's off are off for it. The limits that sessions above it set stay: a session started by another keeps only the tools the profile and those limits both allow. The session need not exist yet. Answers ProfileNotFound with known, the names of the defined profiles, when none has that name; the session keeps its profile. Fails when the profiles do not arrive within 3 seconds; the next call collects them again.",
      input: Schema.Struct({ session: SessionId, profile: Schema.String }),
      output: Schema.Union([Assigned, ProfileNotFound]),
    }),
    of: Action.define({
      description:
        "Answer the name of the profile assigned to the session, else the nearest profile above it that limits it, which is the one its parent answered when it was started, else null. The name may be one no defined profile has, such as when the plugin that defined it is off; a session with such a name anywhere above it sees no tools.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.NullOr(Schema.String),
    }),
  },
  hooks: {
    define: Hook.define({
      description:
        "Runs once after pico starts, when an assign or a session with a profile first needs the profiles, and the profiles it answers stay until pico restarts: a plugin cannot add, change or remove one while pico runs, and a plugin pico.toml turns off defines none. A session's model sees, of the tools plugins register with pico/tools, those whose action matches a pattern in allow, when allow is set, and none whose action matches a pattern in deny or belongs to a plugin in off. A profile is also a limit on every session that session starts: when a session is started, it is limited by its parent's profile and by every limit its parent was under, and it sees only the tools every one of them allows and has off the plugins in off of any of them. This holds for the child's own profile too, and later assigns to the parent do not change a child that exists. A pattern is an action name, such as pico/files/read, or a plugin name and /*, such as pico/shell/*, which matches every action of that plugin; allow = [] leaves no tools. The plugins named in off are off for the session: pico/profiles takes them out of the list pico/loop/plugins-on answers, so none of their handlers of pico/loop's request, reply and tool-call hooks, of pico/tools/session-tools and of pico/files/readers runs for it: with pico/fetch in off, the session's read takes no URL. Their handlers of a hook that runs for every plugin, such as pico/loop/archived and pico/loop/deleted, still run, and their actions still answer; pico/profiles itself cannot be off. Extend handlers append profiles named after their plugin, such as acme/reviewer. A name two profiles share defines neither. A session whose profile, or any profile above it, is not defined sees no tools; the plugins in off of the defined ones are still off for it. A handler that fails, or runs past a timeout of its own, is skipped, so its profiles stay undefined until pico restarts. When the hook does not finish within 3 seconds, everything that waited for it fails, since pico/profiles cannot tell what the sessions may see: a run of a session with a profile ends Failed, and an assign and a read for such a session fail. The next need then runs the hook again, so a handler may run more than once and must give the same profiles each time. A handler must not call pico/profiles/assign, nor pico/loop/plugins-on or render, pico/tools/run or search, or pico/files/read for a session with a profile: each waits for this hook, until the 3 seconds are over. To read a file, call pico/files/read without a session.",
      value: Schema.Array(Profile),
      onFailure: "skip",
    }),
  },
});
