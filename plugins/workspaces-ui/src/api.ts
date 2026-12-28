import * as Schema from "effect/Schema";
import * as Feature from "effect/ui/Feature";
import { Plugin } from "@usepico/kernel-api";
import { UiPlugin } from "@usepico/ui/client";

export const WorkspacesUiApi = Plugin.api("pico/workspaces-ui", {});

export class SessionTree extends Feature.Service<SessionTree>()("pico/workspaces-ui/tree", {
  props: Schema.Struct({}),
}) {}

export const WorkspacesUi = UiPlugin.api("pico/workspaces-ui", { features: [SessionTree] });
