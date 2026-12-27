import * as Schema from "effect/Schema";
import { Hook, Plugin } from "@usepico/kernel-api";

const Folder = Schema.String.check(
  Schema.isPattern(/^(?:\/|[A-Za-z]:[\\/]|[\\/]{2})/u, {
    expected: "an absolute path, such as /Users/me/acme/skills",
  }),
);

export const SkillsApi = Plugin.api("pico/skills", {
  hooks: {
    roots: Hook.define({
      description:
        "Collects the folders a plugin keeps skills in. pico/skills runs it for each model request, once for each plugin that is on for the session, on an empty list, and lists the skills of the folders found there after those of the user's own folders. Each folder holds one folder per skill with a SKILL.md in it, and the skill's name and description come from that file's frontmatter. The value is absolute paths: a plugin appends path.join(import.meta.dirname, \"skills\") in an extend handler and keeps the paths already there. The folders are read on each request, so an edited SKILL.md applies to the next one. A folder that does not exist or is a file logs one warning naming the plugin, and a skill file that is broken logs one too; the other skills stay. A handler that fails, returns a relative path, or takes more than 5 seconds costs only its plugin's folders, with a warning. A skill whose name the user has too, in a project's .agents/skills, <home>/user/skills or ~/.agents/skills, is left out for the user's, including a user's skill that hides itself. Two plugins' skills of one name are both listed, told apart by path. A skill with disable-model-invocation: true is not listed.",
      value: Schema.Array(Folder),
      onFailure: "skip",
    }),
  },
});
