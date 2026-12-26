import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, Drafts } from "@usepico/ui/client";
import { Workspace, WorkspaceId, WorkspacesApi } from "@usepico/workspaces/api";
import styles from "./new-page.module.css";

class Workspaces extends Query.StreamService<Workspaces>()("pico/conversation-ui/Workspaces", {
  success: Schema.Array(Workspace),
  error: Schema.String,
  persist: true,
}) {}

export const workspaces = Workspaces.toLayer(
  Daemon.useSync(
    (daemon) => () =>
      daemon
        .subscribe(WorkspacesApi.actions.watch, {})
        .pipe(
          Stream.mapError((failed) => (failed._tag === "Failed" ? failed.message : failed.reason)),
        ),
  ),
);

class Choose extends Command.Service<Choose>()("pico/conversation-ui/Choose", {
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

const ChoiceMessage = UiSchema.TaggedEnum({ Chose: { workspace: Schema.String } });

// The workspace the first message goes to. An archived one is not in the list, and pico would refuse it.
export const WorkspaceChoice = Html.component({
  name: "WorkspaceChoice",
  props: Schema.Struct({ session: SessionId, workspace: WorkspaceId }),
  model: Schema.Struct({}),
  message: ChoiceMessage,
  queries,
}).make({
  init: () => ({}),
  update: {
    Chose: ($, { workspace }) => {
      const chosen = AsyncResult.getOrElse($.queries.workspaces, () => []).find(
        ({ id }) => id === workspace,
      );
      return chosen === undefined
        ? $.model
        : $.run(
            Choose.make({ session: $.props.session, workspace: chosen.id }).pipe(Command.asNoop),
          );
    },
  },
  view: (h) => {
    const list = AsyncResult.getOrElse(h.queries.workspaces, () => []);
    const chosen = chosenIn(h.queries.workspaces, h.props.workspace);
    return h.div.class(styles.choice).children(
      h.select
        .class(styles.select)
        .attr("aria-label", "Workspace")
        .value(chosen?.id ?? "")
        .on("change", ({ value }) => ChoiceMessage.Chose({ workspace: value }))
        .children(
          chosen === undefined &&
            h.option.key("none").attrs({ value: "", disabled: "" }).children("Choose a workspace"),
          ...list.map(({ id, name }) => h.option.key(id).attr("value", id).children(name)),
        ),
      chosen !== undefined && h.span.class(styles.path).children(chosen.projects.join(", ")),
    );
  },
});
