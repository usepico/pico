import * as Layer from "effect/Layer";
import { UiPlugin } from "@usepico/ui/client";
import { Composer, ComposerUi } from "./api.ts";
import { ComposerView } from "./ui/composer.ts";
import { controls } from "./ui/controls.ts";
import { drafts } from "./ui/drafts.ts";
import { panels } from "./ui/panels.ts";
import { stopping } from "./ui/stopping.ts";

export default UiPlugin.define(ComposerUi, {
  features: Composer.toLayer(ComposerView).pipe(
    Layer.provide([drafts, panels, controls, stopping]),
  ),
});
