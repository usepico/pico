import * as Layer from "effect/Layer";
import * as AtomRegistry from "effect/reactivity/AtomRegistry";
import { readingLines, UiPlugin } from "@usepico/ui/client";
import { AttachButton, Composer, ComposerUi, MessageText, SendButton } from "./api.ts";
import { ComposerView } from "./ui/composer.ts";
import { drafts } from "./ui/drafts.ts";
import { MessageTextView } from "./ui/chip/message-text.ts";
import { panels } from "./ui/panels.ts";
import { row } from "./ui/row/list.ts";
import { AttachButtonView, SendButtonView } from "./ui/row/markup.ts";
import { popups } from "./ui/field/popup-host.ts";
import { stopping } from "./ui/stopping.ts";

export default UiPlugin.define(ComposerUi, {
  features: Layer.merge(
    Layer.merge(SendButton.toLayer(SendButtonView), AttachButton.toLayer(AttachButtonView)),
    Layer.mergeAll(
      Composer.toLayer(ComposerView).pipe(
        Layer.provide([
          drafts,
          readingLines.pipe(Layer.provide(AtomRegistry.layer)),
          panels,
          row,
          popups,
          stopping,
        ]),
      ),
      MessageText.toLayer(MessageTextView),
    ),
  ),
});
