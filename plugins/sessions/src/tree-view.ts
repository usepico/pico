import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import * as Query from "effect/ui/Query";
import * as UiSchema from "effect/ui/UiSchema";
import type * as View from "effect/ui/View";
import * as Html from "effect/ui/html/Html";
import { SessionId } from "@usepico/transcript/api";
import { Layout } from "@usepico/ui/client";
import { SessionChat, SessionTree } from "./features.ts";
import { type SessionNode, SessionLists, treeOf } from "./tree.ts";

export class Lists extends Query.StreamService<Lists>()("pico/sessions/Lists", {
  success: SessionLists,
  error: Schema.String,
  persist: true,
}) {}

export const TreeMessage = UiSchema.TaggedEnum({ ClickedSession: { session: SessionId } });

const sessionItem = (
  h: Html.H<typeof TreeMessage.Type>,
  node: SessionNode,
): View.Content<typeof TreeMessage.Type> =>
  h.li.key(node.id).children(
    h.button
      .attr("type", "button")
      .on("click", TreeMessage.ClickedSession({ session: node.id }))
      .children(h.code(node.id), " ", h.span.style({ opacity: "0.7" }).children(node.cwd)),
    node.children.length > 0 && h.ul(node.children.map((child) => sessionItem(h, child))),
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
    ClickedSession: ($, { session }) =>
      $.run(Layout.open(SessionChat, { session }, { where: "beside" })),
  },
  view: (h) =>
    h.nav.attr("aria-label", "Sessions").children(
      AsyncResult.match(h.queries.lists, {
        onInitial: () => h.p("Loading…"),
        onFailure: () => h.p.attr("role", "alert").children("The sessions could not be loaded."),
        onSuccess: ({ value }) =>
          treeOf(value).map((group) =>
            h.section
              .key(group.key)
              .attr("aria-label", group.name)
              .children(
                h.h2(group.name),
                group.sessions.length === 0
                  ? h.p("No sessions")
                  : h.ul(group.sessions.map((node) => sessionItem(h, node))),
              ),
          ),
      }),
    ),
});
