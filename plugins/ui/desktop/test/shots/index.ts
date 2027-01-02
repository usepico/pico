import { ask } from "./ask.ts";
import { automationUi } from "./automation-ui.ts";
import { composerUi } from "./composer-ui.ts";
import { contextWindowUi } from "./context-window-ui.ts";
import { conversationUi } from "./conversation-ui.ts";
import { diffUi } from "./diff-ui.ts";
import { editUi } from "./edit-ui.ts";
import { filesUi } from "./files-ui.ts";
import { historyUi } from "./history-ui.ts";
import { htmlUi } from "./html-ui.ts";
import { imagesUi } from "./images-ui.ts";
import { jobsUi } from "./jobs-ui.ts";
import { keysUi } from "./keys-ui.ts";
import { markdownPreview } from "./markdown-preview.ts";
import { markdownUi } from "./markdown-ui.ts";
import { mentionsUi } from "./mentions-ui.ts";
import { mermaidUi } from "./mermaid-ui.ts";
import { messageRailUi } from "./message-rail-ui.ts";
import { modelsUi } from "./models-ui.ts";
import { paletteUi } from "./palette-ui.ts";
import { pdfUi } from "./pdf-ui.ts";
import { relayUi } from "./relay-ui.ts";
import { restrictedUi } from "./restricted-ui.ts";
import { rewindUi } from "./rewind-ui.ts";
import { settingsUi } from "./settings-ui.ts";
import { themeUi } from "./theme-ui.ts";
import { treeUi } from "./tree-ui.ts";
import { ui } from "./ui.ts";
import { uiDesktop } from "./ui-desktop.ts";
import { uiMobile } from "./ui-mobile.ts";
import { usageUi } from "./usage-ui.ts";
import { workspacesUi } from "./workspaces-ui.ts";
import type { PluginShots } from "./define.ts";

// ask and composer-ui come first; the plugins after them keep the order of their names.
export const known: ReadonlyArray<PluginShots> = [
  ask,
  composerUi,
  automationUi,
  contextWindowUi,
  conversationUi,
  diffUi,
  editUi,
  filesUi,
  historyUi,
  htmlUi,
  imagesUi,
  jobsUi,
  keysUi,
  markdownPreview,
  markdownUi,
  mentionsUi,
  mermaidUi,
  messageRailUi,
  modelsUi,
  paletteUi,
  pdfUi,
  relayUi,
  restrictedUi,
  rewindUi,
  settingsUi,
  themeUi,
  treeUi,
  ui,
  uiDesktop,
  uiMobile,
  usageUi,
  workspacesUi,
];
