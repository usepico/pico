import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { FileView } from "@usepico/files-ui/api";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const HtmlUiApi = Plugin.api("pico/html-ui", {});

export const viewType = "pico/html-ui/view";

export const maxContentHeight = 2000;

export const contentViewportHeight = 600;

export class HtmlView extends Feature.Service<HtmlView>()("pico/html-ui/html", {
  props: Schema.Struct({
    html: Schema.String,
    title: Schema.String,
    height: Schema.optionalKey(Schema.Literals(["content", "fill"])),
    top: Schema.optionalKey(Schema.Finite),
  }),
}) {}

export const HtmlUi = UiPlugin.api("pico/html-ui", { features: [HtmlView, FileView(viewType)] });
