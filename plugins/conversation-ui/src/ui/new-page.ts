import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Command from "effect/ui/Command";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as Menu from "effect/ui/kit/Menu";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { type Workspace, WorkspaceId } from "@usepico/workspaces/api";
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
  workspace: WorkspaceId,
) => AsyncResult.getOrElse(list, () => []).find(({ id }) => id === workspace);

export const NewHeading = Html.component({
  name: "NewHeading",
  props: Schema.Struct({ workspace: WorkspaceId }),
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
});

const ChoiceEvent = UiSchema.TaggedEnum({ AskedForNew: {} });

const newItem = "new";

// The workspace the first message goes to. An archived one is not in the list, and pico would refuse it.
export const WorkspaceChoice = Html.component({
  name: "WorkspaceChoice",
  props: Schema.Struct({ session: SessionId, workspace: WorkspaceId }),
  model: Schema.Struct({ open: Schema.Boolean }),
  message: ChoiceMessage,
  events: ChoiceEvent,
  queries,
}).make({
  init: () => ({ open: false }),
  update: {
    RequestedOpen: ($) => $.set({ open: true }),
    RequestedClose: ($) => $.set({ open: false }),
    Picked: ($, { value }) => {
      if (value === newItem) return $.emit(ChoiceEvent.AskedForNew());
      const chosen = AsyncResult.getOrElse($.queries.workspaces, () => []).find(
        ({ id }) => id === value,
      );
      return chosen === undefined
        ? $.model
        : $.run(
            Choose.make({ session: $.props.session, workspace: chosen.id }).pipe(Command.asNoop),
          );
    },
  },
  view: (h, { open }) => {
    const { workspaces } = h.queries;
    // Whether the draft's workspace is open is not known yet.
    if (AsyncResult.isInitial(workspaces)) return h.div.class(styles.choice);
    const list = AsyncResult.getOrElse(workspaces, () => []);
    const chosen = chosenIn(workspaces, h.props.workspace);
    const label = chosen?.name ?? "Choose a workspace";
    return Menu.Menu(h, {
      props: {
        open,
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
        Settled: () => undefined,
      },
      view: (menu) =>
        h.div.class(styles.choice).children(
          menu
            .trigger({ element: h.button.class(styles.chip) })
            .attr("aria-label", chosen === undefined ? label : `Workspace: ${label}`)
            .children(h.span.class(styles.label).children(label)),
          chosen !== undefined && h.span.class(styles.path).children(chosen.projects.join(", ")),
          menu.positioner(h.div.class(styles.positioner)).children(
            menu.popup(h.div.class(styles.menu)).children(
              list.length > 0 &&
                menu
                  .radioGroup(h.div)
                  .attr("aria-label", "Workspace")
                  .children(
                    ...list.map(({ id, name }) =>
                      menu
                        .radioItem({
                          element: h.div.class(styles.item),
                          value: id,
                          closeOnClick: true,
                        })
                        .children(name),
                    ),
                  ),
              list.length > 0 && menu.separator(h.div.class(styles.separator)),
              menu
                .item({ element: h.div.class(styles.item), value: newItem })
                .children("New workspace…"),
            ),
          ),
        ),
    });
  },
});
