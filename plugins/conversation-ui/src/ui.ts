import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { ActionName } from "@usepico/kernel-api";
import { KeysUi } from "@usepico/keys-ui/api";
import { readingLines, UiPlugin } from "@usepico/ui/client";
import { ComposerUi } from "@usepico/composer-ui/api";
import {
  archivedNoticeType,
  Conversation,
  ConversationUi,
  footerTypes,
  RowFooter,
  RowList,
  TailFooter,
} from "./api.ts";
import { foldRows } from "./rows.ts";
import { archivedNotice } from "./ui/archived/notice.ts";
import { ConversationView } from "./ui/conversation.ts";
import { restore } from "./ui/new-page/restore.ts";
import { rows } from "./ui/rows/rows-query.ts";
import { focusMessage } from "./ui/focus-message.ts";
import { HeldEntries } from "./ui/rows/held-entries.ts";
import { copyView } from "./ui/footer/copy.ts";
import { footerList, RowFooterView, TailFooterView } from "./ui/footer/footer.ts";
import { timeView } from "./ui/footer/time.ts";
import { choose } from "./ui/new-page/new-page.ts";
import { claimSessionMentions } from "./ui/mention-link.ts";
import { newWorkspace } from "./ui/new-workspace.ts";
import { pages } from "./ui/page.ts";
import { RowListView } from "./ui/row-list.ts";
import { sideList } from "./ui/sides.ts";
import { seen } from "./seen/ui.ts";
import { rowViews } from "./ui/row-views.ts";
import { conversationTitle } from "./ui/title.ts";
import { toolViewList } from "./ui/tool/views.ts";
import { workspaces } from "./ui/workspaces.ts";

export default UiPlugin.define(ConversationUi, {
  features: Layer.merge(
    RowList.toLayer(RowListView),
    Layer.mergeAll(
      Conversation.toLayer(ConversationView).pipe(
        Layer.provide([sideList, pages, restore, choose, workspaces]),
        Layer.provide(seen),
      ),
      ...rowViews,

      archivedNotice,
      copyView,
      timeView,
    ),
  ).pipe(
    Layer.provideMerge(RowFooter.toLayer(RowFooterView).pipe(Layer.provide(footerList))),
    Layer.provideMerge(TailFooter.toLayer(TailFooterView).pipe(Layer.provide(footerList))),
    Layer.provideMerge(toolViewList),
    Layer.provideMerge(Layer.provideMerge(rows, HeldEntries.layer)),
    Layer.merge(newWorkspace.pipe(Layer.provide(workspaces))),
    Layer.merge(readingLines),
    Layer.provide(AtomRegistry.layer),
  ),
  commands: [focusMessage],
  titles: [UiPlugin.title(Conversation, conversationTitle)],
  hooks: [
    claimSessionMentions,
    ComposerUi.hooks.panels.on("extend", (panels) => [
      ...panels,
      { type: ActionName.make(archivedNoticeType) },
    ]),
    ConversationUi.hooks.rows.on("init", foldRows),
    ConversationUi.hooks.footer.on("init", (items) => [
      ...items,
      { type: ActionName.make(footerTypes.copy) },
      { type: ActionName.make(footerTypes.time) },
    ]),
    KeysUi.hooks.bindings.on("extend", (all) => [
      ...all,
      { key: "Mod+L", command: focusMessage.id },
    ]),
  ],
});
