import * as Feature from "effect/ui/Feature";
import { readMention } from "@usepico/mentions/api";
import { isSkillMentionId, skillMention } from "@usepico/skills/api";
import { Links } from "@usepico/ui/client";
import { SkillPage } from "./api.ts";

export const claimSkillMentions = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const mention = readMention(link.href);
  return mention?.type === skillMention && isSkillMentionId(mention.id)
    ? {
        ...link,
        target: { feature: SkillPage[Feature.TypeId].name, props: { path: mention.id } },
      }
    : link;
});
