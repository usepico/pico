import { Plugin } from "@usepico/kernel-api";
import { BlockView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const TreeUiApi = Plugin.api("pico/tree-ui", {});

export const treeType = "pico/tree-ui/tree";

export const TreeUi = UiPlugin.api("pico/tree-ui", { features: [BlockView(treeType)] });
