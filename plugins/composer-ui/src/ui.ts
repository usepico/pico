import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Composer, ComposerUi, MessageText } from "./api.ts";
import { ComposerView } from "./ui/composer.ts";
import { drafts } from "./ui/drafts.ts";
import { MessageTextView } from "./ui/chip/message-text.ts";
import { controls, panels } from "./ui/panels.ts";
import { popups } from "./ui/field/popup-host.ts";
import { stopping } from "./ui/stopping.ts";

export default UiPlugin.define(ComposerUi, {
  features: Layer.mergeAll(
    Composer.toLayer(ComposerView).pipe(
      Layer.provide([drafts, panels, controls, popups, stopping]),
    ),
    MessageText.toLayer(MessageTextView),
  ),
});
