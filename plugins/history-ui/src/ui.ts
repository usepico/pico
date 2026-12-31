import * as Layer from "effect/Layer";
import { ActionName } from "@usepico/kernel-api";
import { PaletteUi } from "@usepico/palette-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { HistoryPage, HistoryUi, messagesType } from "./api.ts";
import { unarchive } from "./ui/commands.ts";
import { queries } from "./ui/data.ts";
import { messagesSource } from "./ui/palette.ts";
import { HistoryView } from "./ui/page.ts";

export default UiPlugin.define(HistoryUi, {
  features: Layer.mergeAll(messagesSource, HistoryPage.toLayer(HistoryView)).pipe(
    Layer.provide([queries, unarchive]),
  ),
  hooks: [
    PaletteUi.hooks.sources.on("final", (all) => [
      ...all,
      { type: ActionName.make(messagesType), title: "Messages" },
    ]),
  ],
  tabs: [HistoryPage],
  titles: [UiPlugin.title(HistoryPage, "History")],
});
