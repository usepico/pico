import * as Layer from "effect/Layer";
import { ComposerUi } from "@usepico/composer-ui/api";
import { ActionName } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";
import { JobsUi, trayType } from "./api.ts";
import { tray } from "./ui/tray.ts";
import { pending } from "./ui/pending.ts";

export default UiPlugin.define(JobsUi, {
  features: tray.pipe(Layer.provide(pending)),
  hooks: [
    ComposerUi.hooks.panels.on("extend", (panels) => [
      ...panels,
      { type: ActionName.make(trayType) },
    ]),
  ],
});
