import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Feature from "effect/ui/Feature";
import * as Html from "effect/ui/html/Html";
import { ActionName } from "@usepico/kernel-api";
import { readMention } from "@usepico/mentions/api";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { Links, UiPlugin } from "@usepico/ui/client";

const type = "acme/tickets-ui/tickets";
const ticket = "acme/tickets-ui/ticket";

const tickets = [
  { id: "T-101", title: "Dock lights flicker", state: "open" },
  { id: "T-102", title: "Kelp survey", state: "closed" },
];

class TicketPage extends Feature.Service<TicketPage>()("acme/tickets-ui/ticket-page", {
  props: Schema.Struct({ id: Schema.String }),
}) {}

const TicketView = Html.component({
  name: "TicketPage",
  props: TicketPage.props,
  model: Schema.Struct({}),
  message: Schema.Never,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => h.p(`Ticket ${h.props.id}`),
});

export default UiPlugin.define(
  UiPlugin.api("acme/tickets-ui", { features: [MentionSource(type), TicketPage] }),
  {
    features: Layer.merge(
      MentionSource(type).toLayer({
        search: (query) =>
          Stream.make(
            tickets
              .filter(({ id, title }) =>
                `${id} ${title}`.toLowerCase().includes(query.toLowerCase()),
              )
              .map(({ id, title, state }) => ({
                type: ticket,
                id,
                label: `${id} ${title}`,
                detail: state,
              })),
          ),
      }),
      TicketPage.toLayer(TicketView),
    ),
    hooks: [
      MentionsUi.hooks.sources.on("extend", (all) => [
        ...all,
        { type: ActionName.make(type), title: "Tickets" },
      ]),
      Links.on("final", (link) => {
        const mention = readMention(link.href);
        return link.target === null && mention?.type === ticket
          ? {
              ...link,
              target: { feature: "acme/tickets-ui/ticket-page", props: { id: mention.id } },
            }
          : link;
      }),
    ],
  },
);
