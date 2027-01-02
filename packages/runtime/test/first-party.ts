// @effect-diagnostics nodeBuiltinImport:off
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect } from "@effect/vitest";

export const row = (pkg: string, name: string, status: string) =>
  expect.stringMatching(
    new RegExp(`^${RegExp.escape(pkg)} +${RegExp.escape(name)} +${RegExp.escape(status)}$`, "u"),
  );

const repo = `${import.meta.dirname}/../../..`;

const packageDirs = [
  ...readdirSync(`${repo}/plugins`).map((dir) => `${repo}/plugins/${dir}`),
  `${repo}/packages/daemon`,
];

// A deleted plugin leaves its ignored node_modules behind, a directory with no package.json.
const manifests = packageDirs
  .filter((dir) => existsSync(`${dir}/package.json`))
  .map((dir): { readonly name: string; readonly exports?: Record<string, unknown> } =>
    JSON.parse(readFileSync(`${dir}/package.json`, "utf8")),
  )
  .toSorted((a, b) => (a.name < b.name ? -1 : 1));

export const uiPackages = manifests
  .filter(({ exports }) => exports?.["./ui"])
  .map(({ name }) => name);

const plugins = manifests.map(({ name }) => name.replace(/^@usepico\//u, ""));

type Shown = Readonly<Record<string, readonly [name: string, status: string]>>;

const offByDefault: Shown = {
  "hold-runs": ["pico/hold-runs", "off  off by default"],
  relay: ["pico/relay", "off  off by default"],
  "restricted-ui": ["pico/restricted-ui", "off  off by default"],
};

const picoRow = (plugin: string, changed: Shown = {}) =>
  row(
    `@usepico/${plugin}`,
    ...(changed[plugin] ?? offByDefault[plugin] ?? ([`pico/${plugin}`, "on"] as const)),
  );

export const picoRows = (changed: Shown = {}) => plugins.map((plugin) => picoRow(plugin, changed));

export const report = (changed: Shown = {}) => [...picoRows(changed), "pico-daemon ready", ""];
