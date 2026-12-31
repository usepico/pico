import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { commandFailed, MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { matchItems } from "@usepico/palette-ui/api";
import { SkillsApi, skillMention } from "@usepico/skills/api";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import { SkillPage, SkillsUi, skillsSourceType } from "./api.ts";
import { claimSkillMentions } from "./links.ts";
import { SkillPageView, skillName } from "./page.ts";

const source = MentionSource(skillsSourceType).toLayer({
  search: (query, { session }) =>
    Stream.fromEffect(
      Effect.gen(function* () {
        const daemon = yield* Daemon;
        const skills = yield* Effect.mapError(
          daemon.call(SkillsApi.actions.list, { session }),
          commandFailed,
        );
        return matchItems(
          query,
          skills.map(({ name, description, path }) => ({
            type: skillMention,
            id: path,
            label: name,
            detail: description,
          })),
        ).map(({ type, id, label, detail, marks }) => ({ type, id, label, detail, marks }));
      }),
    ),
});

export default UiPlugin.define(SkillsUi, {
  features: Layer.merge(source, SkillPage.toLayer(SkillPageView)),
  titles: [UiPlugin.title(SkillPage, ({ path }) => Stream.succeed(skillName(path)))],
  hooks: [
    claimSkillMentions,
    MentionsUi.hooks.sources.on("init", (all) => [
      ...all,
      { type: ActionName.make(skillsSourceType), title: "Skills", order: 1 },
    ]),
  ],
});
