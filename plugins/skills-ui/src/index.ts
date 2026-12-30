import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { MentionsUiApi } from "@usepico/mentions-ui/api";
import { SkillsApi } from "@usepico/skills/api";
import { UiApi } from "@usepico/ui/api";
import { SkillsUiApi } from "./api.ts";

export const skillsUi = Plugin.define(SkillsUiApi, {
  requires: [UiApi, MentionsUiApi, SkillsApi],
  setup: () => Effect.succeed({}),
});

export default skillsUi;
