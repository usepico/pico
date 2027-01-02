import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import {
  AttachButton,
  Composer,
  ComposerUi,
  MessageText,
  SendButton,
  SessionStarter,
} from "./api.ts";
import { ComposerView } from "./ui/composer.ts";
import { drafts } from "./ui/drafts.ts";
import { MessageTextView } from "./ui/chip/message-text.ts";
import { panels } from "./ui/panels.ts";
import { row } from "./ui/row/list.ts";
import { AttachButtonView, SendButtonView } from "./ui/row/markup.ts";
import { popups } from "./ui/field/popup-host.ts";
import { stopping } from "./ui/stopping.ts";
import { SessionStarterView } from "./ui/session-starter/starter.ts";
import { startWith } from "./ui/session-starter/start-with.ts";

export default UiPlugin.define(ComposerUi, {
  features: Layer.merge(
    Layer.merge(SendButton.toLayer(SendButtonView), AttachButton.toLayer(AttachButtonView)),
    Layer.mergeAll(
      Composer.toLayer(ComposerView).pipe(Layer.provide([drafts, panels, row, popups, stopping])),
      MessageText.toLayer(MessageTextView),
      SessionStarter.toLayer(SessionStarterView).pipe(Layer.provide(startWith)),
    ),
  ),
});
