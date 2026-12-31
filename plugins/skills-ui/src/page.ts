import * as Schema from "effect/Schema";
import * as Html from "effect/ui/html/Html";
import { FilePage } from "@usepico/files-ui/api";
import { SkillPage } from "./api.ts";
import styles from "./skills.module.css";

export const SkillPageView = Html.component({
  name: "SkillPage",
  props: SkillPage.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) =>
    FilePage.render(h, {
      key: "file",
      props: { path: h.props.path },
      fallback: () => h.p.class(styles.notice).children("The file page is not available"),
    }),
});

// The folder of the skill, which names its tab: every SKILL.md has the same name.
export const skillName = (path: string) => {
  const parts = path.split("/").filter((part) => part !== "");
  if (parts.at(-1) === "SKILL.md") parts.pop();
  return parts.at(-1) ?? path;
};
