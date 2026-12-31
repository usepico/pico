import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Html from "effect/ui/html/Html";
import * as UiSchema from "effect/ui/UiSchema";
import {
  AskPairing,
  CloseHosts,
  type HostRow,
  HostsState,
  type HostsView,
  ReadAgain,
  RemoveHost,
  RenameHost,
  RestoreHost,
  ShowHost,
  StartOver,
} from "../../page/api.ts";

const Message = UiSchema.TaggedEnum({
  PressedAdd: { scan: Schema.Boolean },
  PressedShow: { hostId: Schema.String },
  PressedClose: {},
  PressedRename: { hostId: Schema.String, name: Schema.String },
  TypedName: { text: Schema.String },
  SubmittedRename: {},
  CancelledRename: {},
  Renamed: {},
  FailedRename: { problem: Schema.String },
  PressedRemove: { hostId: Schema.String },
  PressedUndo: {},
  PressedReadAgain: {},
  PressedStartOver: {},
  Declined: {},
});

type H = Html.H<typeof Message.Type>;

const taken = (name: string) => `You already have a host named ${name}.`;

const relays = (row: HostRow) =>
  row.relays.length === 0
    ? "No route"
    : `Relay ${row.relays.map((relay) => new URL(relay).host).join(", ")}`;

// The name that a screen reader says, when several buttons on the screen show the same words.
const button = (h: H, label: string, message: typeof Message.Type, key: string, named?: string) =>
  h.button
    .key(key)
    .attr("type", "button")
    .attr("aria-label", named ?? label)
    .on("click", message)
    .children(label);

const notice = (h: H, view: HostsView) =>
  view._tag === "Ready" && view.pending !== null
    ? h.div
        .key("notice")
        .class("pico-notice")
        .attr("role", "status")
        .children(
          h.span(`Removed ${view.pending.name}. Its sessions stay there.`),
          button(h, "Undo", Message.PressedUndo(), "undo"),
        )
    : undefined;

// The words around a ring of circles, the way the phone says that it has no host yet.
const start = (h: H) =>
  h.section
    .key("start")
    .class("pico-start")
    .attr("aria-labelledby", h.id("title"))
    .children(
      h.div
        .class("pico-mark")
        .attr("aria-hidden", "true")
        .children(...Array.from({ length: 16 }, (_, at) => h.span.key(`${at}`))),
      h.h1.attr("id", h.id("title")).children("Where does pico run?"),
      h.p(
        "pico works on your computer, and this phone talks to it. To get a code, open Pair a phone in pico's settings there, or run pico pair in a terminal.",
      ),
      h.button
        .key("scan")
        .class("pico-primary")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: true }))
        .children("Scan the code"),
      h.button
        .key("enter")
        .class("pico-quiet")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: false }))
        .children("Enter it by hand"),
    );

const unreadable = (h: H, problem: string, confirming: boolean) =>
  h.section
    .key("unreadable")
    .class("pico-start")
    .attr("role", "alert")
    .children(
      h.h1("This phone could not read its hosts"),
      h.p(`${problem}. Nothing was changed.`),
      button(h, "Read it again", Message.PressedReadAgain(), "again"),
      confirming
        ? h.div
            .key("confirm")
            .children(
              h.p("This forgets every host on this phone. Their sessions stay on their computers."),
              h.button
                .key("over")
                .attr("type", "button")
                .on("click", Message.PressedStartOver())
                .children("Start over with an empty list"),
              button(h, "Keep it", Message.Declined(), "keep"),
            )
        : button(h, "Start over…", Message.PressedStartOver(), "start-over"),
    );

const home = (h: H) =>
  h.section
    .key("home")
    .class("pico-start")
    .children(
      h.h1("Hosts"),
      h.p(
        "bun run mobile started this app on the pico of its home, and the app stays with that one. To add hosts, stop bun run mobile, close the app and open it again.",
      ),
      button(h, "Close", Message.PressedClose(), "close"),
    );

const row = (
  h: H,
  host: HostRow,
  current: boolean,
  renaming: { readonly text: string; readonly problem: string | null } | null,
) =>
  h.li
    .key(host.hostId)
    .class("pico-host")
    .children(
      renaming === null
        ? h.h2.children(host.name, current && h.span.class("pico-tag").children(" Current"))
        : h.form
            .key("rename")
            .attr("novalidate", "")
            .on("submit", Message.SubmittedRename())
            .children(
              h.label(
                "Host name",
                h.input
                  .attrs({
                    type: "text",
                    autocomplete: "off",
                    autocapitalize: "none",
                    maxlength: "64",
                  })
                  .value(renaming.text)
                  .on("input", ({ value }) => Message.TypedName({ text: value })),
              ),
              renaming.problem !== null && h.p.attr("role", "alert").children(renaming.problem),
              h.button.attr("type", "submit").children("Save"),
              button(h, "Cancel", Message.CancelledRename(), "cancel"),
            ),
      renaming === null &&
        h.p
          .class("pico-line")
          .children(host.paired ? relays(host) : "Unpaired. pico no longer accepts this phone."),
      renaming === null &&
        host.hostName !== host.name &&
        h.p.class("pico-line").children(`Called ${host.hostName} on its computer`),
      renaming === null &&
        h.div
          .class("pico-actions")
          .children(
            button(h, `Open ${host.name}`, Message.PressedShow({ hostId: host.hostId }), "open"),
            !host.paired &&
              button(
                h,
                "Pair again",
                Message.PressedAdd({ scan: false }),
                "pair-again",
                `Pair ${host.name} again`,
              ),
            button(
              h,
              "Rename",
              Message.PressedRename({ hostId: host.hostId, name: host.name }),
              "rename",
              `Rename ${host.name}`,
            ),
            button(
              h,
              "Remove",
              Message.PressedRemove({ hostId: host.hostId }),
              "remove",
              `Remove ${host.name}`,
            ),
          ),
    );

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
  }),
  message: Message,
  queries: { hosts: { query: HostsState, args: () => ({}) } },
}).make({
  init: () => ({ renaming: null, confirming: false }),
  update: {
    PressedAdd: ($, { scan }) => $.run(AskPairing.make({ scan }).pipe(Command.asNoop)),
    PressedShow: ($, { hostId }) => $.run(ShowHost.make({ hostId }).pipe(Command.asNoop)),
    PressedClose: ($) => $.run(CloseHosts.make().pipe(Command.asNoop)),
    PressedRename: ($, { hostId, name }) =>
      $.evolve({ renaming: { hostId, text: name, problem: null } }),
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
                problem: problem._tag === "Taken" ? taken(problem.name) : problem.problem,
              }),
          }),
        ),
      );
    },
    CancelledRename: ($) => $.evolve({ renaming: null }),
    Renamed: ($) => $.evolve({ renaming: null }),
    FailedRename: ($, { problem }) =>
      $.evolve({ renaming: (renaming) => renaming && { ...renaming, problem } }),
    PressedRemove: ($, { hostId }) => $.run(RemoveHost.make({ hostId }).pipe(Command.asNoop)),
    PressedUndo: ($) => $.run(RestoreHost.make().pipe(Command.asNoop)),
    PressedReadAgain: ($) =>
      $.evolve({ confirming: false }).run(ReadAgain.make().pipe(Command.asNoop)),
    PressedStartOver: ($) =>
      $.model.confirming
        ? $.evolve({ confirming: false }).run(StartOver.make().pipe(Command.asNoop))
        : $.evolve({ confirming: true }),
    Declined: ($) => $.evolve({ confirming: false }),
  },
  view: (h, model) => {
    const view = Option.getOrUndefined(AsyncResult.value(h.queries.hosts));
    if (view === undefined) return h.div;
    const body = (() => {
      switch (view._tag) {
        case "Home":
          return home(h);
        case "Unreadable":
          return unreadable(h, view.problem, model.confirming);
        case "Ready":
          return view.hosts.length === 0
            ? start(h)
            : h.section
                .key("hosts")
                .class("pico-hosts")
                .attr("aria-labelledby", h.id("title"))
                .children(
                  h.header.children(
                    h.h1.attr("id", h.id("title")).children("Hosts"),
                    view.current !== null && button(h, "Done", Message.PressedClose(), "done"),
                  ),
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
                  button(h, "Add a host", Message.PressedAdd({ scan: false }), "add"),
                );
      }
    })();
    return h.div.children(notice(h, view), body);
  },
});
