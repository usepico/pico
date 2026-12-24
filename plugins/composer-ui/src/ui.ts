import { UiPlugin } from "@usepico/ui/client";
import { Composer, ComposerUi } from "./api.ts";
import { ComposerView } from "./ui/composer.ts";

export default UiPlugin.define(ComposerUi, {
  features: Composer.toLayer(ComposerView),
});
