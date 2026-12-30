import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { UiPlugin } from "@usepico/ui/client";

const type = "acme/tickets-ui/tickets";

const tickets = [
  { id: "T-101", title: "Dock lights flicker", state: "open" },
  { id: "T-102", title: "Kelp survey", state: "closed" },
];

export default UiPlugin.define(
  UiPlugin.api("acme/tickets-ui", { features: [MentionSource(type)] }),
  {
    features: MentionSource(type).toLayer({
      search: (query) =>
        Stream.make(
          tickets
            .filter(({ id, title }) => `${id} ${title}`.toLowerCase().includes(query.toLowerCase()))
            .map(({ id, title, state }) => ({
              type: "acme/tickets-ui/ticket",
              id,
              label: `${id} ${title}`,
              detail: state,
            })),
        ),
    }),
    hooks: [
      MentionsUi.hooks.sources.on("extend", (all) => [
        ...all,
        { type: ActionName.make(type), title: "Tickets" },
      ]),
    ],
  },
);
