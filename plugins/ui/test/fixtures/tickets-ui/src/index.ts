import * as Effect from "effect/Effect";
import { Hooks, Plugin } from "@usepico/kernel-api";
import { MentionsApi } from "@usepico/mentions/api";
import { MentionsUiApi } from "@usepico/mentions-ui/api";
import { UiApi } from "@usepico/ui/api";

export const ticketMention = "acme/tickets-ui/ticket";

export default Plugin.define(Plugin.api("acme/tickets-ui", {}), {
  defaultEnabled: false,
  requires: [UiApi, MentionsUiApi],
  setup: () =>
    Effect.as(
      Hooks.on(
        MentionsApi.hooks.expand,
        (items) =>
          Effect.succeed(
            items.map((item) =>
              item.type === ticketMention
                ? { ...item, text: `https://tickets.example.com/${item.id}` }
                : item,
            ),
          ),
        { stage: "extend" },
      ),
      {},
    ),
});
