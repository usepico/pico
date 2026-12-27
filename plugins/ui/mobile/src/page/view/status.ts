import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { type ConnectionState, ConnectionStatus } from "@usepico/ui-page/api";
import { AskPairing, type UpdateState, UpdateStatus, WhichPicoStatus } from "../api.ts";

const Message = UiSchema.TaggedEnum({ PressedPair: {} });

const strip = (h: Html.H<typeof Message.Type>, state: ConnectionState) => {
  switch (state._tag) {
    case "Connecting":
      return h.section
        .class("pico-status")
        .children(h.p.attr("role", "status").children("Connecting…"));
    case "Connected":
      return h.section;
    case "Disconnected":
      return h.section
        .class("pico-status")
        .children(h.p.attr("role", "status").children("Disconnected"), h.p(state.reason));
  }
};

const unpaired = (h: Html.H<typeof Message.Type>) =>
  h.section
    .class("pico-status")
    .children(
      h.p.attr("role", "status").children("This phone was unpaired"),
      h.p("pico no longer accepts it. The conversations it has stay here to read."),
      h.button.attr("type", "button").on("click", Message.PressedPair()).children("Pair again"),
    );

const percent = (done: number, total: number) =>
  total === 0 ? 100 : Math.min(100, Math.floor((done / total) * 100));

// What the app says about pico's page: how far the fetch is, why it failed, or that the newest page did not
// start and the phone shows another.
const update = (h: Html.H<typeof Message.Type>, { progress, refused, installed }: UpdateState) => {
  if (progress._tag === "Fetching")
    return h.section
      .class("pico-status")
      .key("update")
      .children(
        h.p
          .attr("role", "status")
          .children(`Fetching pico's page: ${percent(progress.done, progress.total)}%`),
      );
  if (progress._tag === "Failed")
    return h.section
      .class("pico-status")
      .key("update")
      .children(
        h.p.attr("role", "status").children("pico's page could not be fetched"),
        h.p(progress.reason),
      );
  if (refused !== null)
    return h.section
      .class("pico-status")
      .key("update")
      .children(
        h.p
          .attr("role", "status")
          .children(
            installed
              ? "pico's newest page did not start, and this phone has no page from before"
              : "pico's newest page did not start, so this phone shows the page from before",
          ),
        h.p(refused.reason),
      );
  return undefined;
};

// The strip under the bar, which says why the pages are not live and is empty while they are.
export const Status = Html.component({
  name: "Status",
  props: Schema.Struct({}),
  model: Schema.Struct({}),
  message: Message,
  queries: {
    connection: { query: ConnectionStatus, args: () => ({}) },
    pico: { query: WhichPicoStatus, args: () => ({}) },
    update: { query: UpdateStatus, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: { PressedPair: ($) => $.run(AskPairing.make().pipe(Command.asNoop)) },
  view: (h) => {
    const progress = Option.getOrUndefined(AsyncResult.value(h.queries.update));
    return h.div.children(
      Option.exists(AsyncResult.value(h.queries.pico), ({ _tag }) => _tag === "Unpaired")
        ? unpaired(h)
        : AsyncResult.match(h.queries.connection, {
            onInitial: () => strip(h, { _tag: "Connecting" }),
            onFailure: () => strip(h, { _tag: "Connecting" }),
            onSuccess: ({ value }) => strip(h, value),
          }),
      progress !== undefined && update(h, progress),
    );
  },
});
