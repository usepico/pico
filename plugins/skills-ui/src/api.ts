import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const SkillsUiApi = Plugin.api("pico/skills-ui", {});

export const skillsSourceType = "pico/skills-ui/skills";

export const SkillsUi = UiPlugin.api("pico/skills-ui", {});
