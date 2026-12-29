import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { KeyHint, KeysBar, KeysNotice, KeysUi } from "./api.ts";
import { KeysView } from "./ui/bar.ts";
import { hints, KeyHintView } from "./ui/hints.ts";
import { KeysNoticeView } from "./ui/notice.ts";
import { showKeys } from "./ui/show.ts";

export default UiPlugin.define(KeysUi, {
  features: Layer.mergeAll(
    KeysBar.toLayer(KeysView),
    KeyHint.toLayer(KeyHintView),
    KeysNotice.toLayer(KeysNoticeView),
  ).pipe(Layer.provide(hints)),
  bar: [KeysBar],
  commands: [showKeys],
  titles: [UiPlugin.title(KeysBar, "Keyboard shortcuts")],
});
