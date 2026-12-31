import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Menu from "effect/ui/kit/Menu";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, DraftWorkspace, icon, noWorkspace } from "@usepico/ui/client";
import type { Workspace } from "@usepico/workspaces/api";
import styles from "./new-page.module.css";
import { Workspaces } from "../workspaces.ts";

export class Choose extends Command.Service<Choose>()("pico/conversation-ui/Choose", {
  args: { session: SessionId, workspace: DraftWorkspace },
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

const queries = { workspaces: { query: Workspaces, args: () => ({}) } };

const chosenIn = (
  list: AsyncResult.AsyncResult<ReadonlyArray<Workspace>, unknown>,
  workspace: DraftWorkspace | null,
) => AsyncResult.getOrElse(list, () => []).find(({ id }) => id === workspace);

export const NewHeading = Html.component({
  name: "NewHeading",
  props: Schema.Struct({ workspace: Schema.NullOr(DraftWorkspace) }),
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

// The workspace the first message goes to, or none. An archived one is not in the list, and pico would refuse it.
export const WorkspaceChoice = Html.component({
  name: "WorkspaceChoice",
  props: Schema.Struct({
    session: SessionId,
    workspace: Schema.NullOr(DraftWorkspace),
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
      const chosen =
        value === noWorkspace
          ? noWorkspace
          : AsyncResult.getOrElse($.queries.workspaces, () => []).find(({ id }) => id === value)
              ?.id;
      return chosen === undefined
        ? $.model
        : $.evolve({ picked: $.props.ask }).run(
            Choose.make({ session: $.props.session, workspace: chosen }).pipe(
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
    const isNone = h.props.workspace === noWorkspace;
    const label = chosen?.name ?? (isNone ? "No workspace" : "Choose a workspace");
    return Menu.Menu(h, {
      props: {
        open: menu === "open" || asked,
        align: "start",
        items: [
          ...list.map(({ id, name }) => ({ value: id, label: name, checked: id === chosen?.id })),
          { value: noWorkspace, label: "No workspace", checked: isNone },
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
            .attr("aria-label", chosen === undefined && !isNone ? label : `Workspace: ${label}`)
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
                  list.length > 0 && parts.separator(h.div.class(styles.separator)),
                  parts
                    .radioItem({
                      element: h.div.class(styles.item),
                      value: noWorkspace,
                      closeOnClick: true,
                    })
                    .children(
                      h.span.class(styles.itemIcon),
                      h.span.class(styles.itemLabel).children("No workspace"),
                      isNone && icon(h, "check", styles.check),
                    ),
                ),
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
