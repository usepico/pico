import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { readingLines, UiPlugin } from "@usepico/ui/client";
import { editType, pagerType, RewindUi } from "./api.ts";
import { editLast } from "./ui/command.ts";
import { editItem } from "./ui/edit.ts";
import { pagerItem } from "./ui/pager.ts";

export default UiPlugin.define(RewindUi, {
  features: Layer.mergeAll(editItem, pagerItem, readingLines).pipe(
    Layer.provide(AtomRegistry.layer),
  ),
  commands: [editLast],
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(editType), under: "message" },
      { type: ActionName.make(pagerType), under: "pager" },
    ]),
  ],
});
