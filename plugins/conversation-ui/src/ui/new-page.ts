import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as Stream from "effect/Stream";
import * as Mount from "effect/ui/Mount";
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
  Chose: {},
  PressedEscape: {},
  Closed: {},
  AskedForm: {},
});

// Chose: the draft has the workspace picked from the menu. Dismissed: the menu was closed while the page
// asked for a workspace, without one picked.
const ChoiceEvent = UiSchema.TaggedEnum({ AskedForNew: {}, Chose: {}, Dismissed: {} });

const newItem = "new";

// Fires once when its element is on the page, which is when the page asks for a workspace of a home that has none.
const NoneToChoose = Mount.makeStream("pico/conversation-ui/NoneToChoose", { args: {} }, () =>
  Stream.make(undefined),
);

const escaped = ({ key }: Html.KeyPayload) =>
  key === "Escape" ? ChoiceMessage.PressedEscape() : undefined;

// The workspace the first message goes to. An archived one is not in the list, and pico would refuse it.
export const WorkspaceChoice = Html.component({
  name: "WorkspaceChoice",
  // creating is that the form is open, which has the keys only some frames later.
  // asking is that the page wants a workspace from the user, so the menu stays open, whatever the user does
  // with it, until the page says it is over.
  props: Schema.Struct({
    session: SessionId,
    workspace: Schema.NullOr(WorkspaceId),
    creating: Schema.Boolean,
    asking: Schema.Boolean,
  }),
  // menu "asking" is that New workspace… was picked and the menu is on its way out. The form opens once the
  // menu is gone, as the menu keeps the focus and Escape from it until then. choosing is that a pick has
  // not reached the draft yet.
  model: Schema.Struct({
    menu: Schema.Literals(["closed", "open", "asking"]),
    choosing: Schema.Boolean,
  }),
  message: ChoiceMessage,
  events: ChoiceEvent,
  queries,
}).make({
  init: () => ({ menu: "closed", choosing: false }),
  update: {
    RequestedOpen: ($) =>
      $.model.menu === "asking" || $.props.creating ? $.model : $.evolve({ menu: "open" }),
    RequestedClose: ($) => {
      if ($.model.menu === "asking" || $.model.choosing) return $.model;
      return $.props.asking ? $.emit(ChoiceEvent.Dismissed()) : $.evolve({ menu: "closed" });
    },
    PressedEscape: ($) => ($.model.menu === "asking" ? $.evolve({ menu: "closed" }) : $.model),
    Closed: ($) =>
      $.model.menu === "asking"
        ? $.evolve({ menu: "closed" }).emit(ChoiceEvent.AskedForNew())
        : $.model,
    AskedForm: ($) => $.emit(ChoiceEvent.AskedForNew()),
    Chose: ($) => $.evolve({ menu: "closed", choosing: false }).emit(ChoiceEvent.Chose()),
    Picked: ($, { value }) => {
      if (value === newItem) return $.evolve({ menu: "asking" });
      const chosen = AsyncResult.getOrElse($.queries.workspaces, () => []).find(
        ({ id }) => id === value,
      );
      return chosen === undefined
        ? $.model
        : $.evolve({ choosing: true }).run(
            Choose.make({ session: $.props.session, workspace: chosen.id }).pipe(
              Command.map(() => ChoiceMessage.Chose()),
            ),
          );
    },
  },
  view: (h, { menu }) => {
    const { workspaces } = h.queries;
    const asked = h.props.asking && !h.props.creating && menu === "closed";
    // Whether the draft's workspace is open is not known yet.
    if (AsyncResult.isInitial(workspaces)) return h.div.class(styles.choice);
    const list = AsyncResult.getOrElse(workspaces, () => []);
    const chosen = chosenIn(workspaces, h.props.workspace);
    const label = chosen?.name ?? "Choose a workspace";
    return Menu.Menu(h, {
      props: {
        open: menu === "open" || (asked && list.length > 0),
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
          asked &&
            list.length === 0 &&
            h.span
              .key("none")
              .onMount(NoneToChoose().pipe(Mount.map(() => ChoiceMessage.AskedForm()))),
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
