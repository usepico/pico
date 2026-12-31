import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const SkillsUiApi = Plugin.api("pico/skills-ui", {});

export const skillsSourceType = "pico/skills-ui/skills";

export class SkillPage extends Feature.Service<SkillPage>()("pico/skills-ui/skill-page", {
  props: Schema.Struct({ path: Schema.String }),
}) {}

export const SkillsUi = UiPlugin.api("pico/skills-ui", { features: [SkillPage] });
