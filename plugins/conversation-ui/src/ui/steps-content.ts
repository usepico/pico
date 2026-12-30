import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Subscription from "effect/ui/Subscription";
import type * as View from "effect/ui/View";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { EntriesLoading } from "@usepico/ui/client";
import { Row } from "../api.ts";
import styles from "./row-views.module.css";
import { HeldEntries } from "./rows/held-entries.ts";

const ContentMessage = UiSchema.TaggedEnum({
  Requested: { request: Schema.NullOr(EntriesLoading) },
  Retried: {},
});

// Fetches the content of a steps row's entries while the row is open, also of those that join it
// meanwhile, and tells the rows inside it whether that content is on its way.
export const StepsContent = Html.component({
  name: "StepsContent",
  props: Schema.Struct({ seqs: Row.fields.seqs }),
  model: Schema.Struct({ request: Schema.NullOr(EntriesLoading), retries: Schema.Finite }),
  message: ContentMessage,
  shares: { value: ({ model }) => ({ loading: model.request?._tag === "Loading" }) },
}).make({
  init: () => ({ request: null, retries: 0 }),
  update: {
    Requested: ($, { request }) => $.evolve({ request }),
    Retried: ($) => $.evolve({ retries: (retries) => retries + 1 }),
  },
  subscriptions: ({ props, model }) => [
    Subscription.make("content", [model.retries, ...props.seqs], () =>
      Stream.unwrap(HeldEntries.useSync((held) => held.load(props.seqs))).pipe(
        Stream.map((request) => ContentMessage.Requested({ request })),
      ),
    ),
  ],
  parts: (p, model) => ({
    request: model.request,
    retry: p.part("button", (b) => b.attr("type", "button").on("click", ContentMessage.Retried())),
  }),
});

export const readsContent = { content: { provider: StepsContent, optional: true } } as const;

export const missingText = (content: { readonly loading: boolean } | undefined) =>
  content?.loading === true ? "Loading…" : "Not loaded";

// What an open row shows below its content while that content is not there: that it waits for pico, or
// why it failed, with a button to try again.
export const contentProblem = <M>(
  h: Html.H<M>,
  request: EntriesLoading | null,
  retry: View.Part<"button", []>,
) => [
  request?._tag === "Offline" &&
    h.p.class(styles.action).attr("role", "status").children("Available when connected to pico"),
  request?._tag === "Failed" &&
    h.div
      .class(styles.problem)
      .children(
        h.p
          .class(styles.failed)
          .attr("role", "alert")
          .children(`The content could not be loaded: ${request.message}`),
        retry(h.button.class(styles.retry)).children("Retry"),
      ),
];
