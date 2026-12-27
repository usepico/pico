import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { SkillsApi } from "@usepico/skills/api";

const GuideApi = Plugin.api("pico/guide", {});

export const guide = Plugin.define(GuideApi, {
  requires: [SkillsApi],
  setup: () =>
    Hooks.on(
      SkillsApi.hooks.roots,
      (roots) => Effect.succeed([...roots, `${import.meta.dirname}/../skills`]),
      { stage: "extend" },
    ),
});

export default guide;
