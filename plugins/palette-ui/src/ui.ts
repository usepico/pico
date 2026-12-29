import * as Layer from "effect/Layer";
import { KeysUi } from "@usepico/keys-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import { openId, PaletteBox, PaletteUi } from "./api.ts";
import { BoxView } from "./ui/box.ts";
import { openPalette } from "./ui/open.ts";
import { builtIn } from "./ui/sources.ts";

export default UiPlugin.define(PaletteUi, {
  features: Layer.mergeAll(PaletteBox.toLayer(BoxView), builtIn),
  bar: [PaletteBox],
  commands: [openPalette],
  hooks: [KeysUi.hooks.bindings.on("extend", (all) => [...all, { key: "Mod+K", command: openId }])],
});
