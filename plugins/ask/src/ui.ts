import { PanelView } from "@usepico/composer-ui/api";
import { ComposerUi } from "@usepico/composer-ui/api";
import { ConversationUi, rowTypes } from "@usepico/conversation-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";
import { askKind, panelType } from "./api.ts";
import { card } from "./ui/card.ts";

export const AskUi = UiPlugin.api("pico/ask", { features: [PanelView(panelType)] });

export default UiPlugin.define(AskUi, {
  features: card,
  hooks: [
    ComposerUi.hooks.panels.on("extend", (panels) => [
      ...panels,
      { type: ActionName.make(panelType) },
    ]),
    // The ask entry reaches the window whole, and the card shows it, so no row does.
    ConversationUi.hooks.rows.on("init", (rows) =>
      rows.filter(
        ({ type, data }) =>
          !(type === rowTypes.entry && (data as { readonly kind?: unknown }).kind === askKind),
      ),
    ),
  ],
});
