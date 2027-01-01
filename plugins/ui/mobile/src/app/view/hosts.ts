import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import {
  AskPairing,
  CloseHosts,
  HostsState,
  ReadAgain,
  RemoveHost,
  RenameHost,
  RestoreHost,
  ShowHost,
  StartOver,
} from "../../page/api.ts";
import { row } from "./host-row.ts";
import { Message, problemOf } from "./hosts-message.ts";
import { bar, home, notice, start, unreadable } from "./start-screens.ts";

const taken = (name: string) => `You already have a host named ${name}.`;

// A change that the app could not make leaves everything as it was, and the person is told so.
const attempt = (what: string, then = "Nothing changed.") =>
  Command.match({
    onSuccess: () => Message.Succeeded(),
    onFailure: (reason: string) =>
      Message.Failed({ problem: `Could not ${what}: ${reason}. ${then}` }),
  });

// The Hosts screen, and the start screen while the phone has no host. It is the first thing the app shows.
export const HostsPage = Html.component({
  name: "HostsPage",
  props: Schema.Struct({}),
  model: Schema.Struct({
    renaming: Schema.NullOr(
      Schema.Struct({
        hostId: Schema.String,
        text: Schema.String,
        problem: Schema.NullOr(Schema.String),
      }),
    ),
    // The press on Start over, which asks once more before it replaces the list.
    confirming: Schema.Boolean,
    // The list was read again on a press, and could not be read.
    again: Schema.Boolean,
    // The change that failed last, which left everything as it was.
    problem: Schema.NullOr(Schema.String),
  }),
  message: Message,
  queries: { hosts: { query: HostsState, args: () => ({}) } },
}).make({
  init: () => ({ renaming: null, confirming: false, again: false, problem: null }),
  update: {
    PressedAdd: ($, { scan }) =>
      $.evolve({ problem: null }).run(AskPairing.make({ scan }).pipe(Command.asNoop)),
    PressedShow: ($, { hostId, name }) =>
      $.evolve({ problem: null }).run(ShowHost.make({ hostId }).pipe(attempt(`open ${name}`))),
    PressedClose: ($) =>
      $.evolve({ problem: null }).run(CloseHosts.make().pipe(attempt("close the hosts"))),
    PressedRename: ($, { hostId, name }) =>
      $.evolve({ renaming: { hostId, text: name, problem: null }, problem: null }),
    TypedName: ($, { text }) =>
      $.evolve({ renaming: (renaming) => renaming && { ...renaming, text, problem: null } }),
    SubmittedRename: ($) => {
      const { renaming } = $.model;
      if (renaming === null) return $.model;
      return $.run(
        RenameHost.make({ hostId: renaming.hostId, name: renaming.text }).pipe(
          Command.match({
            onSuccess: () => Message.Renamed(),
            onFailure: (problem) =>
              Message.FailedRename({
                problem:
                  problem._tag === "Taken"
                    ? taken(problem.name)
                    : `Could not rename: ${problem.problem}. Nothing changed.`,
              }),
          }),
        ),
      );
    },
    CancelledRename: ($) => $.evolve({ renaming: null }),
    Renamed: ($) => $.evolve({ renaming: null }),
    FailedRename: ($, { problem }) =>
      $.evolve({ renaming: (renaming) => renaming && { ...renaming, problem } }),
    PressedRemove: ($, { hostId, name }) =>
      $.evolve({ problem: null }).run(RemoveHost.make({ hostId }).pipe(attempt(`remove ${name}`))),
    PressedUndo: ($, { name }) =>
      $.evolve({ problem: null }).run(
        RestoreHost.make().pipe(attempt(`put ${name} back`, "Undo is still here.")),
      ),
    PressedReadAgain: ($) =>
      $.evolve({ confirming: false, again: true, problem: null }).run(
        ReadAgain.make().pipe(attempt("read the list again")),
      ),
    PressedStartOver: ($) =>
      $.model.confirming
        ? $.evolve({ confirming: false, problem: null }).run(
            StartOver.make().pipe(attempt("start over")),
          )
        : $.evolve({ confirming: true }),
    Declined: ($) => $.evolve({ confirming: false }),
    Succeeded: ($) => $.model,
    Failed: ($, { problem }) => $.evolve({ problem }),
  },
  view: (h, model) => {
    const view = Option.getOrUndefined(AsyncResult.value(h.queries.hosts));
    if (view === undefined || (view._tag === "Ready" && (view.bar !== "none" || view.form)))
      return h.div;
    const body = (() => {
      switch (view._tag) {
        case "Home":
          return home(h);
        case "Unreadable":
          return unreadable(h, view.problem, model.confirming, model.again, model.problem);
        case "Ready":
          return view.hosts.length === 0
            ? start(h, model.problem)
            : h.section
                .key("hosts")
                .class("pico-hosts")
                .attr("aria-labelledby", h.id("title"))
                .children(
                  bar(h, "Hosts", view.current === null ? undefined : Message.PressedClose()),
                  problemOf(h, model.problem),
                  h.ul.children(
                    ...view.hosts.map((host) =>
                      row(
                        h,
                        host,
                        host.hostId === view.current,
                        model.renaming?.hostId === host.hostId ? model.renaming : null,
                      ),
                    ),
                  ),
                  h.button
                    .key("add")
                    .attr("type", "button")
                    .class("pico-button pico-add")
                    .on("click", Message.PressedAdd({ scan: false }))
                    .children("Add a host"),
                );
      }
    })();
    return h.div.children(notice(h, view), body);
  },
});
