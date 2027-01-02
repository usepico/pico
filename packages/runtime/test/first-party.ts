// @effect-diagnostics nodeBuiltinImport:off
import { existsSync, readdirSync, readFileSync } from "node:fs";
import { expect } from "@effect/vitest";

export const row = (pkg: string, name: string, status: string) =>
  expect.stringMatching(
    new RegExp(`^${RegExp.escape(pkg)} +${RegExp.escape(name)} +${RegExp.escape(status)}$`, "u"),
  );

const repo = `${import.meta.dirname}/../../..`;

// The daemon reports pico's own plugins by package name. They are the packages under plugins/ and the daemon's own.
const packageDirs = [
  ...readdirSync(`${repo}/plugins`).map((dir) => `${repo}/plugins/${dir}`),
  `${repo}/packages/daemon`,
];

// git leaves the ignored node_modules of a deleted plugin behind, a directory with no package.json.
const manifests = packageDirs
  .filter((dir) => existsSync(`${dir}/package.json`))
  .map((dir): { readonly name: string; readonly exports?: Record<string, unknown> } =>
    JSON.parse(readFileSync(`${dir}/package.json`, "utf8")),
  )
  .toSorted((a, b) => (a.name < b.name ? -1 : 1));

// The packages that export a front end for the desktop and the phone app.
export const uiPackages = manifests
  .filter(({ exports }) => exports?.["./ui"])
  .map(({ name }) => name);

const plugins = manifests.map(({ name }) => name.replace(/^@usepico\//u, ""));

type Shown = Readonly<Record<string, readonly [name: string, status: string]>>;

const offByDefault: Shown = { relay: ["pico/relay", "off  off by default"] };

const picoRow = (plugin: string, changed: Shown = {}) =>
  row(
    `@usepico/${plugin}`,
    ...(changed[plugin] ?? offByDefault[plugin] ?? ([`pico/${plugin}`, "on"] as const)),
  );

export const picoRows = (changed: Shown = {}) => plugins.map((plugin) => picoRow(plugin, changed));

export const report = (changed: Shown = {}) => [...picoRows(changed), "pico-daemon ready", ""];
