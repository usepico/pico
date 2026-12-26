import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Conversation, ConversationUi, RowList } from "./api.ts";
import { foldRows } from "./rows.ts";
import { ConversationView, restore, rows } from "./ui/conversation.ts";
import { HeldEntries } from "./ui/held-entries.ts";
import { choose, workspaces } from "./ui/new-page.ts";
import { pages } from "./ui/page.ts";
import { RowListView } from "./ui/row-list.ts";
import { rowViews } from "./ui/row-views.ts";

export default UiPlugin.define(ConversationUi, {
  features: Layer.mergeAll(
    Conversation.toLayer(ConversationView).pipe(
      Layer.provide([pages, restore, choose, workspaces]),
    ),
    RowList.toLayer(RowListView),
    ...rowViews,
  ).pipe(Layer.provideMerge(Layer.provideMerge(rows, HeldEntries.layer))),
  hooks: [ConversationUi.hooks.rows.on("init", foldRows)],
});
