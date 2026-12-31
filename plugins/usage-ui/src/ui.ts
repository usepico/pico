import * as Layer from "effect/Layer";
import { ActionName } from "@usepico/kernel-api";
import { ConversationUi, footerTypes } from "@usepico/conversation-ui/api";
import { readyModels } from "@usepico/models-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { UsageFooter, UsageUi, usageType } from "./api.ts";
import { UsageItem } from "./ui/usage-item.ts";

export default UiPlugin.define(UsageUi, {
  features: UsageFooter.toLayer(UsageItem).pipe(Layer.provide(readyModels)),
  hooks: [
    ConversationUi.hooks.footer.on("extend", (items) => {
      const at = items.findIndex(({ type }) => type === footerTypes.time);
      const item = { type: ActionName.make(usageType) };
      return at < 0 ? [...items, item] : [...items.slice(0, at), item, ...items.slice(at)];
    }),
  ],
});
