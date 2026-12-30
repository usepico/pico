import * as Layer from "effect/Layer";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi } from "@usepico/conversation-ui/api";
import { readyModels } from "@usepico/models-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { UsageFooter, UsageUi, usageType } from "./api.ts";
import { UsageItem } from "./ui/usage-item.ts";

export default UiPlugin.define(UsageUi, {
  features: UsageFooter.toLayer(UsageItem).pipe(Layer.provide(readyModels)),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => [
      ...items,
      { type: ActionName.make(usageType) },
    ]),
  ],
});
