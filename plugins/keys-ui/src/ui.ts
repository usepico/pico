import { UiPlugin } from "@usepico/ui/client";
import { KeysBar, KeysUi } from "./api.ts";
import { KeysView } from "./ui/bar.ts";
import { showKeys } from "./ui/show.ts";

export default UiPlugin.define(KeysUi, {
  features: KeysBar.toLayer(KeysView),
  bar: [KeysBar],
  commands: [showKeys],
  titles: [UiPlugin.title(KeysBar, "Keyboard shortcuts")],
});
