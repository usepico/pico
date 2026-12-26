import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as Command from "effect/ui/Command";
import * as Component from "effect/ui/Component";
import * as Mount from "effect/ui/Mount";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import * as HtmlCommand from "effect/ui/html/HtmlCommand";
import { SessionId } from "@usepico/transcript/api";
import { Drafts, isMod, Layout, Tabs } from "@usepico/ui/client";
import { Conversation, NewWorkspace } from "@usepico/conversation-ui/api";
import { newUlid } from "@usepico/ulid";
import { WorkspaceId } from "@usepico/workspaces/api";
import { SessionTree } from "../api.ts";
import { hasWorkspace, newSession } from "../new-session.ts";
import { type DraftNode, type SessionGroup, type SessionNode, treeOf } from "../tree.ts";
import { DraftRows, Lists } from "./draft-rows.ts";
import styles from "./tree.module.css";

class Discarded extends Query.StreamService<Discarded>()("pico/workspaces-ui/Discarded", {
  success: Schema.Array(SessionId),
}) {}

export const discarded = Discarded.toLayer(
  Drafts.useSync(
    (drafts) => () => Stream.map(drafts.discarded, (all) => all.map(({ session }) => session)),
  ),
);

class New extends Command.Service<New>()("pico/workspaces-ui/New", {
  success: Schema.NullOr(SessionId),
}) {}

class BeginIn extends Command.Service<BeginIn>()("pico/workspaces-ui/BeginIn", {
  args: { workspace: WorkspaceId },
  success: SessionId,
}) {}

class Discard extends Command.Service<Discard>()("pico/workspaces-ui/Discard", {
  args: { session: SessionId },
  success: Schema.Boolean,
}) {}

class Restore extends Command.Service<Restore>()("pico/workspaces-ui/Restore", {
  args: { session: SessionId },
}) {}

export const commands = Layer.mergeAll(
  New.toLayer(
    Effect.gen(function* () {
      const tabs = yield* Tabs;
      const open = yield* newSession;
      return () =>
        Effect.flatMap(Stream.runHead(tabs.all), (shown) =>
          open(Option.match(shown, { onNone: () => [], onSome: ({ near }) => near })),
        );
    }),
  ),
  // The lists may not have the workspace yet, so nothing asks them for it.
  BeginIn.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ workspace }) =>
          Effect.gen(function* () {
            const session = SessionId.make(yield* newUlid);
            yield* drafts.begin(session, workspace);
            return session;
          }),
    ),
  ),
  Discard.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ session }) =>
          drafts.discard(session),
    ),
  ),
  Restore.toLayer(
    Drafts.useSync(
      (drafts) =>
        ({ session }) =>
          drafts.restore(session),
    ),
  ),
);

const Where = Schema.Literals(["reuse", "beside"]);

const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Where },
  ClickedNew: { where: Where },
  ClickedNewWorkspace: { where: Where },
  ClosedNewWorkspace: {},
  CreatedWorkspace: { workspace: WorkspaceId, where: Where },
  Began: { session: Schema.NullOr(SessionId), where: Where },
  ClickedDiscard: { session: SessionId },
  DiscardedDraft: { session: SessionId, restorable: Schema.Boolean },
  ClickedUndo: { session: SessionId },
  TookFocus: {},
  DiscardedChanged: { sessions: Schema.Array(SessionId) },
});

const Undo = Html.ref("Undo", "button");

const TakeFocus = Mount.make(
  "pico/workspaces-ui/TakeFocus",
  {},
  (row: { readonly focus: () => void }) => Effect.sync(() => row.focus()),
);

type H = Html.H<typeof TreeMessage.Type>;

const clicked = (
  message: (args: { readonly where: typeof Where.Type }) => typeof TreeMessage.Type,
  keys: Pick<Html.PointerPayload, "ctrl" | "meta">,
) => {
  if (isMod(keys)) return message({ where: "beside" });
  // Control+click is a right click on a Mac, the one platform where Control is not Mod.
  return keys.ctrl ? undefined : message({ where: "reuse" });
};

// A button that opens a conversation in the place of the one in use, or beside it with Mod.
const opener = (h: H, message: Parameters<typeof clicked>[0]) =>
  h.button
    .attr("type", "button")
    .on("click", (click) => clicked(message, click))
    // Chromium clicks a focused button on the keypress of Enter, which Command+Enter can lack.
    .on(
      "keydown",
      (press) => (press.key === "Enter" && isMod(press) ? clicked(message, press) : undefined),
      { preventDefault: true },
    );

const openerOf = (h: H, session: SessionId) =>
  opener(h, ({ where }) => TreeMessage.ClickedSession({ session, where }));

const sessionItem = (h: H, node: SessionNode) =>
  h.li
    .key(node.id)
    .children(
      openerOf(h, node.id)
        .class(styles.session)
        .attr("title", node.cwd)
        .children(
          h.code.class(styles.id).children(node.id),
          " ",
          h.span.class(styles.cwd).children(node.cwd),
        ),
    );

const draftItem = (h: H, { id, name, sending }: DraftNode, restored: boolean) => {
  const row = openerOf(h, id)
    .class(styles.session, styles.draft)
    .children(
      h.span.class(styles.name).children(name),
      " ",
      h.span.class(styles.mark).children(sending ? "Sending" : "Draft"),
    );
  return h.li
    .key(id)
    .class(styles.draftItem)
    .children(
      restored ? row.onMount(TakeFocus().pipe(Mount.map(() => TreeMessage.TookFocus()))) : row,
      !sending &&
        h.button
          .class(styles.discard)
          .attrs({ type: "button", "aria-label": `Discard draft ${name}` })
          .on("click", TreeMessage.ClickedDiscard({ session: id }))
          .children("×"),
    );
};

const groupSection = (
  h: H,
  { key, name, drafts, sessions }: SessionGroup,
  restored: SessionId | null,
) =>
  h.section
    .key(key)
    .class(styles.group)
    .attr("aria-label", name)
    .children(
      h.h2.class(styles.heading).children(name),
      drafts.length + sessions.length === 0
        ? h.p.class(styles.note).children("No sessions")
        : h.ul
            .class(styles.sessions)
            .children(
              ...drafts.map((node) => draftItem(h, node, node.id === restored)),
              ...sessions.map((node) => sessionItem(h, node)),
            ),
    );

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  // undo is the draft discarded last here, until the next click in the tree; restored is the one an Undo
  // here brought back, until its row took the focus; creating is where the first session of the workspace opens,
  // while the form for that workspace is open.
  model: Schema.Struct({
    undo: Schema.NullOr(SessionId),
    restored: Schema.NullOr(SessionId),
    creating: Schema.NullOr(Where),
  }),
  message: TreeMessage,
  queries: {
    lists: { query: Lists, args: () => ({}) },
    drafts: { query: DraftRows, args: () => ({}) },
    discarded: {
      query: Discarded,
      args: () => ({}),
      onChange: (result) =>
        Option.match(AsyncResult.value(result), {
          onNone: () => undefined,
          onSome: (sessions) => TreeMessage.DiscardedChanged({ sessions }),
        }),
    },
  },
}).make({
  init: () => ({ undo: null, restored: null, creating: null }),
  update: {
    ClickedSession: ($, { session, where }) =>
      $.evolve({ undo: null, restored: null }).run(
        Layout.open(Conversation, { session }, { where }),
      ),
    ClickedNew: ($, { where }) =>
      $.evolve({ undo: null, restored: null }).run(
        New.make().pipe(Command.map((session) => TreeMessage.Began({ session, where }))),
      ),
    ClickedNewWorkspace: ($, { where }) =>
      $.evolve({ undo: null, restored: null, creating: where }),
    ClosedNewWorkspace: ($) => $.evolve({ creating: null }),
    CreatedWorkspace: ($, { workspace, where }) =>
      $.evolve({ creating: null }).run(
        BeginIn.make({ workspace }).pipe(
          Command.map((session) => TreeMessage.Began({ session, where })),
        ),
      ),
    Began: ($, { session, where }) =>
      session === null ? $.model : $.run(Layout.open(Conversation, { session }, { where })),
    ClickedDiscard: ($, { session }) =>
      $.run(
        Discard.make({ session }).pipe(
          Command.map((restorable) => TreeMessage.DiscardedDraft({ session, restorable })),
        ),
      ),
    DiscardedDraft: ($, { session, restorable }) =>
      restorable
        ? $.evolve({ undo: session, restored: null }).run(
            HtmlCommand.focus(Undo, () => Component.noop),
          )
        : $.model,
    ClickedUndo: ($, { session }) =>
      $.evolve({ undo: null, restored: session }).run(
        Restore.make({ session }).pipe(Command.asNoop),
      ),
    TookFocus: ($) => $.evolve({ restored: null }),
    DiscardedChanged: ($, { sessions }) =>
      $.model.undo === null || sessions.includes($.model.undo) ? $.model : $.evolve({ undo: null }),
  },
  view: (h, { undo, restored, creating }) =>
    h.nav
      .class(styles.tree)
      .attr("aria-label", "Sessions")
      .children(
        ...AsyncResult.match(h.queries.lists, {
          onInitial: () => [h.p.class(styles.note).children("Loading…")],
          onFailure: () => [
            h.p
              .class(styles.alert)
              .attr("role", "alert")
              .children("The sessions could not be loaded."),
          ],
          onSuccess: ({ value }) => [
            // One element for both, so that the form gives the focus back to it when the first workspace came
            // from elsewhere meanwhile.
            opener(
              h,
              hasWorkspace(value.workspaces)
                ? TreeMessage.ClickedNew
                : TreeMessage.ClickedNewWorkspace,
            )
              .key("new")
              .class(styles.new)
              .children(hasWorkspace(value.workspaces) ? "New session" : "New workspace"),
            ...treeOf(
              value,
              AsyncResult.getOrElse(h.queries.drafts, () => []),
            ).map((group) => groupSection(h, group, restored)),
          ],
        }),
        creating !== null &&
          NewWorkspace.render(h, {
            key: "new-workspace",
            props: {},
            onEmit: {
              Created: ({ workspace }) =>
                TreeMessage.CreatedWorkspace({ workspace, where: creating }),
              Closed: () => TreeMessage.ClosedNewWorkspace(),
            },
            fallback: () =>
              h.p
                .class(styles.alert)
                .attr("role", "alert")
                .children("The form for a new workspace is not available"),
          }),
        h.div
          .key("undo")
          .class(undo !== null && styles.undo)
          .children(
            h.span.attr("role", "status").children(undo !== null && "Draft discarded"),
            undo !== null &&
              h.button
                .ref(Undo)
                .class(styles.undoButton)
                .attr("type", "button")
                .on("click", TreeMessage.ClickedUndo({ session: undo }))
                .children("Undo"),
          ),
      ),
});
