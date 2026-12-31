import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { readMention } from "@usepico/mentions/api";
import { SessionId, sessionMention } from "@usepico/transcript/api";
import { Links } from "@usepico/ui/client";
import { Conversation } from "../api.ts";

const isSession = Schema.is(SessionId);

export const claimSessionMentions = Links.on("final", (link) => {
  if (link.target !== null) return link;
  const mention = readMention(link.href);
  return mention?.type === sessionMention && isSession(mention.id)
    ? {
        ...link,
        target: { feature: Conversation[Feature.TypeId].name, props: { session: mention.id } },
      }
    : link;
});
