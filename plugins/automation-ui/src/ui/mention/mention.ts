import * as Stream from "effect/Stream";
import { automationMention } from "@usepico/automation/api";
import { MentionSource } from "@usepico/mentions-ui/api";
import { matchItems } from "@usepico/palette-ui/api";
import { automationMentionsType } from "../../api.ts";
import { listedAutomations } from "./automation-lookup.ts";

export const automationMentions = MentionSource(automationMentionsType).toLayer({
  search: (query) =>
    listedAutomations.pipe(
      Stream.map((automations) =>
        matchItems(query, automations).map(({ id, label, detail, marks }) => ({
          type: automationMention,
          id,
          label,
          detail,
          marks,
        })),
      ),
    ),
});
