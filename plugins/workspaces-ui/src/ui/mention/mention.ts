import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { MentionSource } from "@usepico/mentions-ui/api";
import { sessionMention } from "@usepico/transcript/api";
import { sessionMentionsType } from "../../api.ts";
import { mentionItems } from "../../mention-items.ts";
import { listedSessions } from "./session-lookup.ts";

export const sessionMentions = MentionSource(sessionMentionsType).toLayer({
  search: (query, { session }) =>
    listedSessions.pipe(
      Stream.mapEffect((rows) =>
        Effect.map(Clock.currentTimeMillis, (now) =>
          mentionItems(query, rows, session, now).map((item) => ({
            type: sessionMention,
            ...item,
          })),
        ),
      ),
    ),
});
