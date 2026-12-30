import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import { UiPlugin, type UiHook } from "@usepico/ui/client";
import { sidebarsOf, tabsOf } from "../../menu.ts";
import { nameOf } from "../../titles.ts";
import type { Plugin } from "../plugins.ts";
import { ShellCommands } from "./shell-commands.ts";
import { ShellOpeners } from "./shell-openers.ts";

const contributionsOf = (
  plugins: ReadonlyArray<Plugin>,
  shell: ReadonlyArray<UiPlugin.Ready>,
): UiPlugin.Contributions => {
  const loaded = plugins.filter((plugin) => plugin._tag === "Loaded");
  return {
    handlers: loaded.flatMap(({ plugin, hooks }) =>
      hooks.map((handler) => ({ ...handler, plugin })),
    ),
    commands: [...shell, ...loaded.flatMap(({ commands }) => commands)],
    sidebars: sidebarsOf(plugins).map(({ feature }) => ({
      feature,
      title: nameOf(plugins, feature),
    })),
    tabs: tabsOf(plugins).map((tab) => ({ ...tab, title: nameOf(plugins, tab.feature) })),
  };
};

// What every plugin's layer reads of the window's plugins: their hook handlers, commands and sidebars,
// and the openers the shell runs, now and after each change.
export const loadedFrom = (
  plugins: Stream.Stream<ReadonlyArray<Plugin>>,
  shell: Stream.Stream<ReadonlyArray<UiPlugin.Ready>>,
  openers: Stream.Stream<ReadonlyArray<UiPlugin.ReadyOpener>> = Stream.empty,
) =>
  Context.make(UiPlugin.Loaded, {
    openers,
    changes: Stream.zipLatest(plugins, shell).pipe(
      Stream.map(([list, commands]) => contributionsOf(list, commands)),
    ),
  });

// The value of a hook that holds an id or null over this list of plugins alone, starting from null.
export const idIn = (hook: UiHook.Hook<string | null>, plugins: ReadonlyArray<Plugin>) =>
  Effect.flatMap(hook.runner, (run) => Stream.runHead(run(Stream.succeed(null)))).pipe(
    Effect.map(Option.getOrNull),
    Effect.provideContext(loadedFrom(Stream.succeed(plugins), Stream.succeed([]))),
  );

// loadedFrom over the commands and openers the shell hands to the plugins.
export const loadedFromShell = (plugins: Stream.Stream<ReadonlyArray<Plugin>>) =>
  Effect.gen(function* () {
    return loadedFrom(
      plugins,
      SubscriptionRef.changes(yield* ShellCommands),
      SubscriptionRef.changes(yield* ShellOpeners),
    );
  });
