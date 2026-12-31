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
  PressedShow: { hostId: Schema.String, name: Schema.String },
  PressedClose: {},
  PressedRename: { hostId: Schema.String, name: Schema.String },
  TypedName: { text: Schema.String },
  SubmittedRename: {},
  CancelledRename: {},
  Renamed: {},
  FailedRename: { problem: Schema.String },
  PressedRemove: { hostId: Schema.String, name: Schema.String },
  PressedUndo: { name: Schema.String },
  PressedReadAgain: {},
  PressedStartOver: {},
  Declined: {},
  Succeeded: {},
  Failed: { problem: Schema.String },
});

type H = Html.H<typeof Message.Type>;

const taken = (name: string) => `You already have a host named ${name}.`;

// A change that the app could not make leaves everything as it was, and the person is told so.
const attempt = (what: string, then = "Nothing changed.") =>
  Command.match({
    onSuccess: () => Message.Succeeded(),
    onFailure: (reason: string) =>
      Message.Failed({ problem: `Could not ${what}: ${reason}. ${then}` }),
  });

const relays = (row: HostRow) =>
  row.relays.length === 0
    ? "No route"
    : `Relay ${row.relays.map((relay) => new URL(relay).host).join(", ")}`;

// The name that a screen reader says, when several buttons on the screen show the same words.
const button = (
  h: H,
  label: string,
  message: typeof Message.Type,
  key: string,
  {
    named,
    look = "quiet",
  }: { readonly named?: string; readonly look?: "quiet" | "filled" | "main" } = {},
) =>
  h.button
    .key(key)
    .attr("type", "button")
    .class(`pico-button pico-${look}`)
    .attr("aria-label", named ?? label)
    .on("click", message)
    .children(label);

const problemOf = (h: H, problem: string | null) =>
  problem === null
    ? undefined
    : h.p.key("problem").class("pico-problem").attr("role", "alert").children(problem);

const notice = (h: H, view: HostsView) =>
  view._tag === "Ready" && view.pending !== null
    ? h.div
        .key("notice")
        .class("pico-notice")
        .attr("role", "status")
        .children(
          h.span(`Removed ${view.pending.name}. Its sessions stay there.`),
          button(h, "Undo", Message.PressedUndo({ name: view.pending.name }), "undo"),
        )
    : undefined;

// A bar with the name of the screen in the middle, and a way back on the left when there is somewhere to go.
const bar = (h: H, title: string, back: typeof Message.Type | undefined) =>
  h.header
    .class("pico-bar")
    .children(
      back === undefined
        ? h.span.class("pico-bar-slot")
        : h.button
            .key("back")
            .attr("type", "button")
            .class("pico-bar-slot pico-back")
            .attr("aria-label", "Back")
            .on("click", back)
            .children(h.span.class("pico-chevron").attr("aria-hidden", "true")),
      h.h1.attr("id", h.id("title")).children(title),
      h.span.class("pico-bar-slot"),
    );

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
        .class("pico-button pico-main")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: true }))
        .children("Scan the code"),
      h.button
        .key("enter")
        .class("pico-button pico-quiet")
        .attr("type", "button")
        .on("click", Message.PressedAdd({ scan: false }))
        .children("Enter it by hand"),
    );

const unreadable = (
  h: H,
  problem: string,
  confirming: boolean,
  again: boolean,
  failure: string | null,
) =>
  h.section
    .key("unreadable")
    .class("pico-start")
    .attr("role", "alert")
    .children(
      h.h1("This phone could not read its hosts"),
      h.p(`${problem}. Nothing was changed.`),
      again && h.p("It was read again just now, and it is still unreadable."),
      problemOf(h, failure),
      button(h, "Read it again", Message.PressedReadAgain(), "again", { look: "main" }),
      confirming
        ? h.div
            .key("confirm")
            .children(
              h.p("This forgets every host on this phone. Their sessions stay on their computers."),
              h.button
                .key("over")
                .class("pico-button pico-filled")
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
      button(h, "Close", Message.PressedClose(), "close", { look: "main" }),
    );

interface Renaming {
  readonly text: string;
  readonly problem: string | null;
}

// Only the name of a host turns into a field while it is renamed: its line stays, and Save and Cancel take the
// place of the actions.
const row = (h: H, host: HostRow, current: boolean, renaming: Renaming | null) => {
  const form = h.id(`rename-${host.hostId}`);
  const open = !current && host.paired;
  return h.li
    .key(host.hostId)
    .class(current ? "pico-host pico-current" : "pico-host")
    .children(
      renaming === null
        ? h.h2.children(host.name, current && h.span.class("pico-tag").children(" Current"))
        : h.form
            .key("rename")
            .attr("id", form)
            .attr("novalidate", "")
            .on("submit", Message.SubmittedRename())
            .children(
              h.label.class("pico-name").children(
                h.span.class("pico-hidden").children("Host name"),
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
              renaming.problem !== null &&
                h.p.attr("role", "alert").class("pico-problem").children(renaming.problem),
            ),
      h.p
        .class("pico-line")
        .children(host.paired ? relays(host) : "Unpaired. pico no longer accepts this phone."),
      host.hostName !== host.name &&
        h.p.class("pico-line").children(`Called ${host.hostName} on its computer`),
      h.div.class("pico-actions").children(
        ...(renaming === null
          ? [
              open &&
                button(
                  h,
                  `Open ${host.name}`,
                  Message.PressedShow({ hostId: host.hostId, name: host.name }),
                  "open",
                  {
                    look: "filled",
                  },
                ),
              !host.paired &&
                button(h, "Pair again", Message.PressedAdd({ scan: false }), "pair-again", {
                  named: `Pair ${host.name} again`,
                  look: "filled",
                }),
              button(
                h,
                "Rename",
                Message.PressedRename({ hostId: host.hostId, name: host.name }),
                "rename",
                {
                  named: `Rename ${host.name}`,
                },
              ),
              button(
                h,
                "Remove",
                Message.PressedRemove({ hostId: host.hostId, name: host.name }),
                "remove",
                {
                  named: `Remove ${host.name}`,
                },
              ),
            ]
          : [
              h.button
                .key("save")
                .attr("type", "submit")
                .attr("form", form)
                .class("pico-button pico-filled")
                .children("Save"),
              button(h, "Cancel", Message.CancelledRename(), "cancel"),
            ]),
      ),
    );
};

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
    if (view === undefined) return h.div;
    const body = (() => {
      switch (view._tag) {
        case "Home":
          return home(h);
        case "Unreadable":
          return unreadable(h, view.problem, model.confirming, model.again, model.problem);
        case "Ready":
          return view.hosts.length === 0
            ? start(h)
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
