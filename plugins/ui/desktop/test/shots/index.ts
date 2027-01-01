import { ask } from "./ask.ts";
import { composerUi } from "./composer-ui.ts";
import { contextWindowUi } from "./context-window-ui.ts";
import { conversationUi } from "./conversation-ui.ts";
import type { PluginShots } from "./define.ts";
import { diffUi } from "./diff-ui.ts";
import { editUi } from "./edit-ui.ts";
import { htmlUi } from "./html-ui.ts";
import { imagesUi } from "./images-ui.ts";
import { markdownUi } from "./markdown-ui.ts";
import { mentionsUi } from "./mentions-ui.ts";
import { mermaidUi } from "./mermaid-ui.ts";
import { messageRailUi } from "./message-rail-ui.ts";
import { modelsUi } from "./models-ui.ts";
import { treeUi } from "./tree-ui.ts";

export const known: ReadonlyArray<PluginShots> = [
  ask,
  composerUi,
  contextWindowUi,
  conversationUi,
  diffUi,
  editUi,
  htmlUi,
  imagesUi,
  markdownUi,
  mentionsUi,
  mermaidUi,
  messageRailUi,
  modelsUi,
  treeUi,
];
