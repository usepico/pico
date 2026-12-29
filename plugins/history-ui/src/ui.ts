import { ActionName } from "@usepico/kernel-api";
import { PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { HistoryUi, messagesType } from "./api.ts";
import { messagesSource } from "./ui/palette.ts";

export default UiPlugin.define(HistoryUi, {
  features: messagesSource,
  hooks: [
    PaletteUi.hooks.sources.on("final", (all) => [
      ...all,
      { type: ActionName.make(messagesType), title: "Messages" },
    ]),
  ],
});
