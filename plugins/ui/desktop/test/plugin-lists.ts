// The first-party plugins that a slow test of one behavior starts, by the folder of each in plugins/. A home
// made with a list turns every other first-party plugin off, so a plugin added later cannot change the test.
import type { PluginList } from "./pico.ts";

// What any window needs: the server it talks to, the page host, the settings that hold the model's login, and
// a model that answers.
const windowPlugins: PluginList = ["server", "settings", "ui", "models", "images", "pi-providers"];

// A conversation that a person reads and writes to, the model picker, and the tree that lists its sessions
// and its workspaces: the tree asks pico/sessions, which needs jobs, which need tools.
export const conversationPlugins: PluginList = [
  ...windowPlugins,
  "transcript",
  "loop",
  "tools",
  "jobs",
  "sessions",
  "conversation-ui",
  "composer-ui",
  "workspaces",
  "workspaces-ui",
  "models-ui",
];

// A conversation with the tree's History entry, the palette that the entry and the + of a Panel open, and the
// Phones tab that a test moves between Spaces.
export const newSessionPlugins: PluginList = [
  ...conversationPlugins,
  "history",
  "history-ui",
  "palette-ui",
  "relay-ui",
];

// A conversation with the ring beside the model picker.
export const composerRowPlugins: PluginList = [
  ...conversationPlugins,
  "completion",
  "compaction",
  "context-window-ui",
];

// A conversation with the Usage button in the reply footer.
export const usagePlugins: PluginList = [...conversationPlugins, "usage-ui"];

// A conversation with the tray of running jobs, and the automations and questions that stand beside it.
export const jobsPlugins: PluginList = [
  ...conversationPlugins,
  "shell",
  "jobs-ui",
  "automation",
  "automation-tools",
  "automation-ui",
  "ask",
];

// A conversation that keeps what it showed while pico is stopped: pictures of files the model read and a
// markdown image.
export const offlinePlugins: PluginList = [
  ...conversationPlugins,
  "files-tools",
  "files-ui",
  "markdown-ui",
  "images-ui",
];

// A conversation whose messages hold chips of files, skills, sessions and automations.
export const mentionLinksPlugins: PluginList = [
  ...conversationPlugins,
  "mentions",
  "mentions-ui",
  "files-tools",
  "files-ui",
  "skills",
  "skills-ui",
  "automation",
  "automation-ui",
  "retention",
  "scratch",
];

// The search box's Messages group with the keyboard shortcuts its launch helper waits for, the titles and
// unread marks of its sessions, and a conversation that hides the messages a rewind took back.
export const historyPlugins: PluginList = [
  ...conversationPlugins,
  "history",
  "history-ui",
  "palette-ui",
  "keys-ui",
  "titles",
  "completion",
  "unread",
  "rewind",
  "rewind-ui",
];
