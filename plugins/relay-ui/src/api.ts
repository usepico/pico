import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const RelayUiApi = Plugin.api("pico/relay-ui", {});

export class Phones extends Feature.Service<Phones>()("pico/relay-ui/phones", {
  props: Schema.Struct({}),
}) {}

export const RelayUi = UiPlugin.api("pico/relay-ui", { features: [Phones] });
