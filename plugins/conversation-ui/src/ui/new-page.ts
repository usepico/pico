import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Menu from "effect/ui/kit/Menu";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { type Workspace, WorkspaceId } from "@usepico/workspaces/api";
import { icon } from "./icons.ts";
import styles from "./new-page.module.css";
import { Workspaces } from "./workspaces.ts";

export class Choose extends Command.Service<Choose>()("pico/conversation-ui/Choose", {
  args: { session: SessionId, workspace: WorkspaceId },
}) {}

export const choose = Choose.toLayer(
  Drafts.useSync(
    (drafts) =>
      ({ session, workspace }) =>
        drafts.update(session, (draft) =>
          draft.start === null ? draft : { ...draft, start: { ...draft.start, workspace } },
        ),
  ),
);

const AskState = Schema.Literals(["open", "choosing", "chosen", "withdrawn"]);

// The composer's ask for a workspace: open while the user may still pick or make one, choosing while the pick
// is written to the draft, then chosen or withdrawn, which the composer is told as the answer.
export const Ask = Schema.Struct({ id: Schema.Int, state: AskState });
type Ask = typeof Ask.Type;

export const endedAs = (ask: Ask | null, state: Ask["state"], from: ReadonlyArray<Ask["state"]>) =>
  ask !== null && from.includes(ask.state) ? { ask: { ...ask, state } } : {};

// What the list of workspaces means for an open ask: none known to exist opens the form, and a failure with no
// earlier list withdraws it, as it does not say that there are none.
export const decided = (
  ask: Ask | null,
  list: AsyncResult.AsyncResult<ReadonlyArray<Workspace>, unknown>,
) => {
  if (ask?.state !== "open") return {};
  const known = AsyncResult.value(list);
  if (Option.isNone(known))
    return AsyncResult.isFailure(list) ? endedAs(ask, "withdrawn", ["open"]) : {};
  return known.value.length === 0 ? { creating: true } : {};
};

const queries = { workspaces: { query: Workspaces, args: () => ({}) } };

const chosenIn = (
  list: AsyncResult.AsyncResult<ReadonlyArray<Workspace>, unknown>,
  workspace: WorkspaceId | null,
) => AsyncResult.getOrElse(list, () => []).find(({ id }) => id === workspace);

export const NewHeading = Html.component({
  name: "NewHeading",
  props: Schema.Struct({ workspace: Schema.NullOr(WorkspaceId) }),
  model: Schema.Struct({}),
  message: Schema.Never,
  queries,
}).make({
  init: () => ({}),
  update: ($) => $.model,
  view: (h) => {
    const chosen = chosenIn(h.queries.workspaces, h.props.workspace);
    return h.h2
      .class(styles.heading)
      .children(
        chosen === undefined ? "What should we do?" : `What should we do in ${chosen.name}?`,
      );
  },
});

const ChoiceMessage = UiSchema.TaggedEnum({
  RequestedOpen: {},
  RequestedClose: {},
  Picked: { value: Schema.String },
  PressedEscape: {},
  Closed: {},
  Chose: {},
});

const ChoiceEvent = UiSchema.TaggedEnum({ AskedForNew: {}, Dismissed: {}, Chose: {} });

const newItem = "new";

const waiting = (
  { ask }: { readonly ask: number | null },
  { picked }: { readonly picked: number | null },
) => ask !== null && picked !== ask;

const escaped = ({ key }: Html.KeyPayload) =>
  key === "Escape" ? ChoiceMessage.PressedEscape() : undefined;

// The workspace the first message goes to. An archived one is not in the list, and pico would refuse it.
export const WorkspaceChoice = Html.component({
  name: "WorkspaceChoice",
  props: Schema.Struct({
    session: SessionId,
    workspace: Schema.NullOr(WorkspaceId),
    creating: Schema.Boolean,
    ask: Schema.NullOr(Schema.Int),
  }),
  // menu "asking": New workspace… was picked and the menu is on its way out; the form opens once it is gone.
  // picked: the ask a workspace was picked for, which is written to the draft before the page answers it.
  model: Schema.Struct({
    menu: Schema.Literals(["closed", "open", "asking"]),
    picked: Schema.NullOr(Schema.Int),
  }),
  message: ChoiceMessage,
  events: ChoiceEvent,
  queries,
}).make({
  init: () => ({ menu: "closed", picked: null }),
  update: {
    RequestedOpen: ($) =>
      $.model.menu === "asking" || $.props.creating ? $.model : $.evolve({ menu: "open" }),
    RequestedClose: ($) => {
      if ($.model.menu === "asking") return $.model;
      return waiting($.props, $.model)
        ? $.emit(ChoiceEvent.Dismissed())
        : $.evolve({ menu: "closed" });
    },
    PressedEscape: ($) =>
      $.model.menu === "asking"
        ? $.evolve({ menu: "closed" }).emit(ChoiceEvent.Dismissed())
        : $.model,
    Closed: ($) =>
      $.model.menu === "asking"
        ? $.evolve({ menu: "closed" }).emit(ChoiceEvent.AskedForNew())
        : $.model,
    Chose: ($) => $.emit(ChoiceEvent.Chose()),
    Picked: ($, { value }) => {
      if (value === newItem) return $.evolve({ menu: "asking" });
      const chosen = AsyncResult.getOrElse($.queries.workspaces, () => []).find(
        ({ id }) => id === value,
      );
      return chosen === undefined
        ? $.model
        : $.evolve({ picked: $.props.ask }).run(
            Choose.make({ session: $.props.session, workspace: chosen.id }).pipe(
              Command.map(() => ChoiceMessage.Chose()),
            ),
          );
    },
  },
  view: (h, { menu, picked }) => {
    const { workspaces } = h.queries;
    const asked = waiting(h.props, { picked }) && !h.props.creating && menu === "closed";
    // Whether the draft's workspace is open is not known yet.
    if (AsyncResult.isInitial(workspaces))
      return h.div
        .class(styles.choice)
        .children(
          waiting(h.props, { picked }) &&
            h.span.attr("role", "status").children("Loading workspaces…"),
        );
    const list = AsyncResult.getOrElse(workspaces, () => []);
    const chosen = chosenIn(workspaces, h.props.workspace);
    const label = chosen?.name ?? "Choose a workspace";
    return Menu.Menu(h, {
      props: {
        open: menu === "open" || asked,
        align: "start",
        items: [
          ...list.map(({ id, name }) => ({ value: id, label: name, checked: id === chosen?.id })),
          { value: newItem, label: "New workspace…" },
        ],
      },
      onEmit: {
        RequestedOpen: () => ChoiceMessage.RequestedOpen(),
        RequestedClose: () => ChoiceMessage.RequestedClose(),
        Picked: ({ value }) => ChoiceMessage.Picked({ value }),
        Highlighted: () => undefined,
        RequestedQuery: () => undefined,
        Settled: ({ open }) => (open ? undefined : ChoiceMessage.Closed()),
      },
      view: (parts) =>
        h.div.class(styles.choice).children(
          parts
            .trigger({ element: h.button.class(styles.chip) })
            .on("keydown", escaped)
            .attr("aria-label", chosen === undefined ? label : `Workspace: ${label}`)
            .children(
              icon(h, "folder", styles.icon),
              h.span.class(styles.label).children(label),
              icon(h, "chevron-down", styles.icon),
            ),
          chosen !== undefined && h.span.class(styles.path).children(chosen.projects.join(", ")),
          h.span
            .class(styles.keys)
            .children(h.kbd.children("⏎"), " send · ", h.kbd.children("⇧⏎"), " newline"),
          parts.positioner(h.div.class(styles.positioner)).children(
            parts.popup(h.div.class(styles.menu)).children(
              list.length > 0 &&
                parts
                  .radioGroup(h.div)
                  .attr("aria-label", "Workspace")
                  .children(
                    ...list.map(({ id, name }) =>
                      parts
                        .radioItem({
                          element: h.div.class(styles.item),
                          value: id,
                          closeOnClick: true,
                        })
                        .children(
                          icon(h, "folder", styles.itemIcon),
                          h.span.class(styles.itemLabel).children(name),
                          id === chosen?.id && icon(h, "check", styles.check),
                        ),
                    ),
                  ),
              list.length > 0 && parts.separator(h.div.class(styles.separator)),
              parts
                .item({ element: h.div.class(styles.item), value: newItem })
                .on("keydown", escaped)
                .children(
                  icon(h, "plus", styles.itemIcon),
                  h.span.class(styles.itemLabel).children("New workspace…"),
                ),
            ),
          ),
        ),
    });
  },
});
