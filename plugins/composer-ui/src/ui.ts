import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Composer, ComposerUi } from "./api.ts";
import { ComposerView, send } from "./ui/composer.ts";

export default UiPlugin.define(ComposerUi, {
  features: Composer.toLayer(ComposerView).pipe(Layer.provide(send)),
});
