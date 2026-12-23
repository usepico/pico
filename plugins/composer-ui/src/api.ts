import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { SessionId } from "@usepico/transcript/api";
import { UiPlugin } from "@usepico/ui/client";

export const ComposerUiApi = Plugin.api("pico/composer-ui", {});

export class Composer extends Feature.Service<Composer>()("pico/composer-ui/composer", {
  props: Schema.Struct({ session: SessionId }),
}) {}

export const ComposerUi = UiPlugin.api("pico/composer-ui", { features: [Composer] });
