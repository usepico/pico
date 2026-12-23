import { Plugin } from "@usepico/kernel-api";
import { BlockView } from "@usepico/markdown-ui/api";
import { UiPlugin } from "@usepico/ui/client";

export const MermaidUiApi = Plugin.api("pico/mermaid-ui", {});

export const diagramType = "pico/mermaid-ui/diagram";

export const MermaidUi = UiPlugin.api("pico/mermaid-ui", { features: [BlockView(diagramType)] });
