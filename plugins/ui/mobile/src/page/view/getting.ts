import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import { ConnectionStatus } from "@usepico/ui-page/api";
import { OpenHosts, type UpdateState, UpdateStatus, WhichPicoStatus } from "../api.ts";

const percent = (done: number, total: number) =>
  total === 0 ? 100 : Math.min(100, Math.floor((done / total) * 100));

const megabytes = (bytes: number) => (bytes / 1_000_000).toFixed(1);

const Message = UiSchema.TaggedEnum({ PressedHosts: {} });

// What the app shows while it has no page of pico's: the fetch of the first one, which is all there is to see.
// The bar stays where it was when the connection ends or a file fails, and the fetch goes on by itself. Each state has
// a way to the Hosts screen, since this page is the only one the host has.
const hostsButton = (h: Html.H<typeof Message.Type>, label: string) =>
  h.button.attr("type", "button").on("click", Message.PressedHosts()).children(label);

export const Getting = Html.component({
  name: "Getting",
  // hasBar: the app shows its bar under this page, which has the way to the hosts, so the page has no button for it.
  props: Schema.Struct({ hasBar: Schema.Boolean }),
  model: Schema.Struct({}),
  message: Message,
  queries: {
    connection: { query: ConnectionStatus, args: () => ({}) },
    update: { query: UpdateStatus, args: () => ({}) },
    pico: { query: WhichPicoStatus, args: () => ({}) },
  },
}).make({
  init: () => ({}),
  update: { PressedHosts: ($) => $.run(OpenHosts.make().pipe(Command.asNoop)) },
  view: (h) => {
    if (Option.exists(AsyncResult.value(h.queries.pico), ({ _tag }) => _tag === "Unpaired"))
      return h.section
        .class(h.props.hasBar ? "pico-getting pico-getting-barred" : "pico-getting")
        .children(
          h.h1("This phone was unpaired"),
          h.p("pico no longer accepts it. Pair it again to get pico's page."),
          hostsButton(h, "Pair again"),
        );
    const update: UpdateState | undefined = Option.getOrUndefined(
      AsyncResult.value(h.queries.update),
    );
    if (update === undefined || !update.installed) return h.div;
    const connection = Option.getOrUndefined(AsyncResult.value(h.queries.connection));
    const { bar, progress, refused } = update;
    const line =
      bar !== null
        ? `${percent(bar.done, bar.total)}% · ${megabytes(bar.done)} of ${megabytes(bar.total)} MB`
        : connection?._tag === "Connected"
          ? "Starting…"
          : "Connecting to pico…";
    return h.section
      .class(h.props.hasBar ? "pico-getting pico-getting-barred" : "pico-getting")
      .children(
        h.h1("Getting pico ready on this phone"),
        bar === null
          ? h.progress.class("pico-getting-bar")
          : h.progress
              .class("pico-getting-bar")
              .attr("max", "100")
              .attr("value", String(percent(bar.done, bar.total))),
        h.p.attr("role", "status").children(line),
        connection?._tag === "Disconnected"
          ? h.div.children(
              h.p.attr("role", "status").children("Disconnected"),
              h.p(connection.reason),
            )
          : undefined,
        progress._tag === "Failed" && connection?._tag !== "Disconnected"
          ? h.p(`${progress.reason}. Trying again.`)
          : undefined,
        refused === null
          ? undefined
          : h.div.children(
              h.p("pico's newest page did not start, and this phone has no page from before"),
              h.p(refused.reason),
            ),
        h.props.hasBar ? undefined : hostsButton(h, "Hosts"),
      );
  },
});
