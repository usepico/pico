import { expect } from "@effect/vitest";

export const row = (pkg: string, name: string, status: string) =>
  expect.stringMatching(
    new RegExp(`^${RegExp.escape(pkg)} +${RegExp.escape(name)} +${RegExp.escape(status)}$`, "u"),
  );

// What the daemon reports of pico's own plugins on a home that sets none of them up.
const plugins = [
  "aside",
  "ask",
  "automation",
  "automation-tools",
  "automation-ui",
  "base",
  "compaction",
  "completion",
  "composer-ui",
  "context-window-ui",
  "conversation-ui",
  "daemon",
  "devices",
  "diff-ui",
  "edit-ui",
  "fetch",
  "files-tools",
  "files-ui",
  "fold",
  "guide",
  "history",
  "history-ui",
  "html",
  "html-ui",
  "images",
  "images-ui",
  "instructions",
  "jobs",
  "jobs-ui",
  "keys-ui",
  "loop",
  "markdown-preview",
  "markdown-ui",
  "mentions",
  "mentions-ui",
  "mermaid",
  "mermaid-ui",
  "message-rail-ui",
  "models",
  "models-ui",
  "palette-ui",
  "pdf-ui",
  "pi-providers",
  "pins",
  "profiles",
  "relay",
  "relay-ui",
  "repl",
  "retention",
  "rewind",
  "rewind-ui",
  "scratch",
  "server",
  "session-tools",
  "sessions",
  "settings",
  "settings-tools",
  "settings-ui",
  "shell",
  "skills",
  "skills-ui",
  "stats",
  "theme-ui",
  "titles",
  "tools",
  "transcript",
  "tree-ui",
  "ui",
  "unread",
  "usage-ui",
  "workspaces",
  "workspaces-ui",
];

type Shown = Readonly<Record<string, readonly [name: string, status: string]>>;

const offByDefault: Shown = { relay: ["pico/relay", "off  off by default"] };

const picoRow = (plugin: string, changed: Shown = {}) =>
  row(
    `@usepico/${plugin}`,
    ...(changed[plugin] ?? offByDefault[plugin] ?? ([`pico/${plugin}`, "on"] as const)),
  );

export const picoRows = (changed: Shown = {}) => plugins.map((plugin) => picoRow(plugin, changed));

export const report = (changed: Shown = {}) => [...picoRows(changed), "pico-daemon ready", ""];
