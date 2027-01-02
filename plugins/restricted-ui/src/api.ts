import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const RestrictedUiApi = Plugin.api("pico/restricted-ui", {});

export class RestrictedBar extends Feature.Service<RestrictedBar>()("pico/restricted-ui/bar", {
  props: Schema.Struct({}),
}) {}

export const RestrictedUi = UiPlugin.api("pico/restricted-ui", { features: [RestrictedBar] });
