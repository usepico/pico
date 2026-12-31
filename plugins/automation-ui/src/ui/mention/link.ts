import * as Feature from "effect/ui/Feature";
import { automationMention } from "@usepico/automation/api";
import { readMention } from "@usepico/mentions/api";
import { Links } from "@usepico/ui/client";
import { AutomationPage } from "../../api.ts";

export const claimAutomationMentions = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const mention = readMention(link.href);
  return mention?.type === automationMention
    ? {
        ...link,
        target: {
          feature: AutomationPage[Feature.TypeId].name,
          props: { automation: mention.id },
        },
      }
    : link;
});
