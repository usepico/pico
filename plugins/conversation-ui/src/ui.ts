import * as Layer from "effect/Layer";
import { KeysUi } from "@usepico/keys-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { Conversation, ConversationUi, RowList } from "./api.ts";
import { foldRows } from "./rows.ts";
import { ConversationView, restore } from "./ui/conversation.ts";
import { rows } from "./ui/rows/rows-query.ts";
import { focusMessage } from "./ui/focus-message.ts";
import { HeldEntries } from "./ui/rows/held-entries.ts";
import { choose } from "./ui/new-page/new-page.ts";
import { newWorkspace } from "./ui/new-workspace.ts";
import { pages } from "./ui/page.ts";
import { RowListView } from "./ui/row-list.ts";
import { seen } from "./seen/ui.ts";
import { rowViews } from "./ui/row-views.ts";
import { conversationTitle } from "./ui/title.ts";
import { workspaces } from "./ui/workspaces.ts";

export default UiPlugin.define(ConversationUi, {
  features: Layer.merge(
    RowList.toLayer(RowListView),
    Layer.mergeAll(
      Conversation.toLayer(ConversationView).pipe(
        Layer.provide([pages, restore, choose, workspaces]),
        Layer.provide(seen),
      ),
      ...rowViews,
    ),
  ).pipe(
    Layer.provideMerge(Layer.provideMerge(rows, HeldEntries.layer)),
    Layer.merge(newWorkspace.pipe(Layer.provide(workspaces))),
  ),
  commands: [focusMessage],
  titles: [UiPlugin.title(Conversation, conversationTitle)],
  hooks: [
    ConversationUi.hooks.rows.on("init", foldRows),
    KeysUi.hooks.bindings.on("extend", (all) => [
      ...all,
      { key: "Mod+L", command: focusMessage.id },
    ]),
  ],
});
