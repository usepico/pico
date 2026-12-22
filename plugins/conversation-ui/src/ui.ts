import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Conversation, ConversationUi, RowList } from "./api.ts";
import { foldRows } from "./rows.ts";
import { ConversationView, rows, send } from "./ui/conversation.ts";
import { provided, RowListView } from "./ui/row-list.ts";
import { rowViews } from "./ui/row-views.ts";

export default UiPlugin.define(ConversationUi, {
  features: Layer.mergeAll(
    Conversation.toLayer(ConversationView),
    RowList.toLayer(RowListView),
    ...rowViews,
  ).pipe(Layer.provideMerge(Layer.mergeAll(rows, send, provided))),
  hooks: [ConversationUi.hooks.rows.on("init", foldRows)],
});
