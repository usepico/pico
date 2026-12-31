import * as Schema from "effect/Schema";
import { Action, Hook, Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { absolute } from "./absolute.ts";

export const skillMention = "pico/skills/skill";

export const isSkillMentionId = (id: string) => absolute.test(id);

const Folder = Schema.String.check(
  Schema.isPattern(absolute, {
    expected: "an absolute path, such as /Users/me/acme/skills",
  }),
);

export const ListedSkill = Schema.Struct({
  name: Schema.String,
  description: Schema.String,
  path: Schema.String,
});

export const SkillsApi = Plugin.api("pico/skills", {
  actions: {
    list: Action.define({
      description:
        "Lists the skills a session may use, as the model's request holds them: the same paths, sorted by name and then path. A session pico does not have, such as a draft, gets the user's folders and the skills of the plugins that are on in pico, with no project folder. Fails when pico/loop/plugins-on does.",
      input: Schema.Struct({ session: SessionId }),
      output: Schema.Array(ListedSkill),
    }),
  },
  hooks: {
    roots: Hook.define({
      description:
        "Collects the folders a plugin keeps skills in. pico/skills runs it for each model request, once for each plugin that is on for the session, starting from an empty list, and lists the skills of the folders it finds together with the user's own, sorted by name and then path. Each folder holds one folder per skill, with a SKILL.md in it whose frontmatter gives the skill's name and description. Append your folder and keep the paths already in the list. A path must be absolute: import.meta.dirname is the folder of the file that uses it, so skills/ beside src/index.ts is path.join(import.meta.dirname, \"..\", \"skills\"). Answer at once, since a slow handler delays every model request. The folders are read on each request, so an edited SKILL.md applies to the next one. A folder that does not exist or is not a folder logs one warning naming the plugin, and a broken skill file logs one; the other skills stay. A handler that fails or returns a relative path costs only its own folders, with a warning. The handlers of one plugin together have 5 seconds; a plugin over that loses all its folders, with a warning. A skill is left out when the user has one of that name in a project's .agents/skills, <home>/user/skills or ~/.agents/skills; a user hides a plugin's skill by writing one of that name with disable-model-invocation: true. Two plugins' skills of one name are both listed, told apart by path. A plugin's own skill with disable-model-invocation: true is not listed.",
      value: Schema.Array(Folder),
      onFailure: "skip",
    }),
  },
});
