import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { type Enabled, layer, PluginStatuses } from "@usepico/kernel";
import { tempDir } from "@usepico/kernel/testing";
import composerUi from "@usepico/composer-ui";
import mentions from "@usepico/mentions";
import mentionsUi from "@usepico/mentions-ui";
import { Plugin } from "@usepico/kernel-api";
import { SkillsApi } from "@usepico/skills/api";
import skillsUi from "@usepico/skills-ui";
import ui from "@usepico/ui";

const skills = Plugin.define(SkillsApi, {
  setup: () => Effect.succeed({ list: { run: () => Effect.succeed([]) } }),
});

const statusOf = (others: ReadonlyArray<Enabled["definition"]>) =>
  Effect.gen(function* () {
    const dir = yield* tempDir;
    const plugins = [skillsUi, ...others].map((definition) => ({
      definition,
      paths: { data: dir, user: dir, homedir: dir },
    }));
    const statuses = Context.get(yield* Layer.build(layer({ plugins })), PluginStatuses);
    return statuses.find((one) => one.plugin.definition === skillsUi)?.status;
  }).pipe(Effect.scoped);

it.effect("is off without pico/skills or pico/mentions-ui, and on beside both", () =>
  Effect.gen(function* () {
    const all = [ui, composerUi, mentions, mentionsUi, skills];
    expect(yield* statusOf(all)).toStrictEqual({ _tag: "On" });
    for (const [missing, name] of [
      [skills, "pico/skills"],
      [mentionsUi, "pico/mentions-ui"],
    ] as const)
      expect(yield* statusOf(all.filter((one) => one !== missing))).toStrictEqual({
        _tag: "Off",
        reason: { _tag: "Requires", plugins: [name] },
      });
  }),
);
