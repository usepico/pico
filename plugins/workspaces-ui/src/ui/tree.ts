import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { isMod, Layout } from "@usepico/ui/client";
import { Conversation } from "@usepico/conversation-ui/api";
import { SessionTree } from "../api.ts";
import { type SessionNode, SessionLists, treeOf } from "../tree.ts";
import styles from "./tree.module.css";

export class Lists extends Query.StreamService<Lists>()("pico/workspaces-ui/Lists", {
  success: SessionLists,
  error: Schema.String,
  persist: true,
}) {}

const TreeMessage = UiSchema.TaggedEnum({
  ClickedSession: { session: SessionId, where: Schema.Literals(["reuse", "beside"]) },
});

const clicked = (session: SessionId, keys: Pick<Html.PointerPayload, "ctrl" | "meta">) => {
  if (isMod(keys)) return TreeMessage.ClickedSession({ session, where: "beside" });
  // Control+click is a right click on a Mac, the one platform where Control is not Mod.
  return keys.ctrl ? undefined : TreeMessage.ClickedSession({ session, where: "reuse" });
};

const sessionItem = (h: Html.H<typeof TreeMessage.Type>, node: SessionNode) =>
  h.li.key(node.id).children(
    h.button
      .class(styles.session)
      .attr("type", "button")
      .attr("title", node.cwd)
      .on("click", (click) => clicked(node.id, click))
      // Chromium clicks a focused button on the keypress of Enter, which Command+Enter can lack.
      .on(
        "keydown",
        (press) => (press.key === "Enter" && isMod(press) ? clicked(node.id, press) : undefined),
        { preventDefault: true },
      )
      .children(
        h.code.class(styles.id).children(node.id),
        " ",
        h.span.class(styles.cwd).children(node.cwd),
      ),
  );

export const Tree = Html.component({
  name: "SessionTree",
  props: SessionTree.props,
  model: Schema.Struct({}),
  message: TreeMessage,
  queries: { lists: { query: Lists, args: () => ({}) } },
}).make({
  init: () => ({}),
  update: {
    ClickedSession: ($, { session, where }) =>
      $.run(Layout.open(Conversation, { session }, { where })),
  },
  view: (h) =>
    h.nav
      .class(styles.tree)
      .attr("aria-label", "Sessions")
      .children(
        AsyncResult.match(h.queries.lists, {
          onInitial: () => h.p.class(styles.note).children("Loading…"),
          onFailure: () =>
            h.p
              .class(styles.alert)
              .attr("role", "alert")
              .children("The sessions could not be loaded."),
          onSuccess: ({ value }) =>
            treeOf(value).map((group) =>
              h.section
                .key(group.key)
                .class(styles.group)
                .attr("aria-label", group.name)
                .children(
                  h.h2.class(styles.heading).children(group.name),
                  group.sessions.length === 0
                    ? h.p.class(styles.note).children("No sessions")
                    : h.ul
                        .class(styles.sessions)
                        .children(group.sessions.map((node) => sessionItem(h, node))),
                ),
            ),
        }),
      ),
});
