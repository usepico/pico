import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import type { PageContent, Started } from "@usepico/page-build/page";
import type { DaemonFailed } from "@usepico/ui/client";

// Why a plugin's ui module is not running: problem is the sentence the + menu shows, reason what follows
// "Its UI did not load: " on the Plugins page.
export interface Failure {
  readonly problem: string;
  readonly reason: string;
}

// A plugin a shell lists: its front-end code, or what is wrong with it. id names the code, and stays while
// the code does; load imports it as a module and answers its exports, and may be asked again.
export type Listed =
  | {
      readonly _tag: "Code";
      readonly plugin: string;
      readonly id: string;
      readonly load: Effect.Effect<unknown, Failure>;
    }
  | { readonly _tag: "Broken"; readonly plugin: string; readonly problem: string };

export type PluginCode = Extract<Listed, { readonly _tag: "Code" }>;

export const isCode = (listed: Listed): listed is PluginCode => listed._tag === "Code";

export const keyOf = ({ plugin, id }: { readonly plugin: string; readonly id: string }) =>
  `${plugin} ${id}`;

// Where a shell's front end gets the plugins' front-end code from.
export class PluginSource extends Context.Service<
  PluginSource,
  {
    // The plugins of the pico the window is connected to. Asked at each connection, and before any of
    // them runs.
    readonly now: Effect.Effect<ReadonlyArray<Listed>, DaemonFailed>;
    // The ones of the last pico the device knows, for a window without one.
    readonly last: Effect.Effect<ReadonlyArray<Listed>>;
  }
>()("pico/ui-page/PluginSource") {}

export const notLoaded =
  (plugin: string) =>
  (reason: string): Failure => ({
    problem: `the ui module of ${plugin} failed to load: ${reason}`,
    reason,
  });

// Imports the module at a path beside page.js and answers its exports.
export type ImportEntry = (entry: string) => Effect.Effect<unknown, string>;

// Imports the module at a path beside this file, where a page's build puts all its files.
export const importBeside: ImportEntry = (entry) =>
  Effect.tryPromise({
    try: (): Promise<unknown> => import(new URL(entry, import.meta.url).href),
    catch: String,
  });

// The plugins of a page that pico has on, with the module each has in that page, and those it has off for a
// problem. A plugin pico has on that the page does not hold is left out, as is one it has off by choice
// or only because the start runs restricted.
export const listedFrom =
  (content: PageContent, importEntry: ImportEntry) =>
  ({ plugins }: Started): ReadonlyArray<Listed> => {
    const modules = new Map(content.plugins.map((each) => [each.package, each]));
    return plugins.flatMap(({ package: pkg, name, status }): ReadonlyArray<Listed> => {
      if (status._tag === "Off")
        return status.problem && !status.restricted
          ? [{ _tag: "Broken", plugin: name ?? pkg, problem: `${pkg}: ${status.reason}` }]
          : [];
      const held = modules.get(pkg);
      return held === undefined || name === null
        ? []
        : [
            {
              _tag: "Code",
              plugin: name,
              id: held.id,
              load: Effect.mapError(importEntry(held.entry), notLoaded(name)),
            },
          ];
    });
  };
