import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import { UiPlugin, type UiHook } from "@usepico/ui/client";
import { sidebarsOf, tabsOf } from "../../menu.ts";
import { nameOf } from "../../titles.ts";
import type { Plugin } from "../plugins.ts";
import { ShellCommands } from "./shell-commands.ts";
import { ShellOpeners } from "./shell-openers.ts";

// The handlers of every loaded plugin, in plugin list order, now and after each change of any plugin's.
const handlersIn = (plugins: ReadonlyArray<Plugin>) =>
  Stream.zipLatestAll(
    Stream.succeed<UiPlugin.Contributions["handlers"]>([]),
    ...plugins.flatMap((each) => {
      if (each._tag !== "Loaded") return [];
      const { plugin, hooks } = each;
      return [
        Stream.map(Stream.isStream(hooks) ? hooks : Stream.succeed(hooks), (handlers) =>
          handlers.map((handler) => ({ ...handler, plugin })),
        ),
      ];
    }),
  ).pipe(Stream.map((lists) => lists.flat()));

const contributionsOf = (
  plugins: ReadonlyArray<Plugin>,
  handlers: UiPlugin.Contributions["handlers"],
  shell: ReadonlyArray<UiPlugin.Ready>,
): UiPlugin.Contributions => {
  const loaded = plugins.filter((plugin) => plugin._tag === "Loaded");
  return {
    handlers,
    commands: [...shell, ...loaded.flatMap(({ commands }) => commands)],
    sidebars: sidebarsOf(plugins).map(({ feature }) => ({
      feature,
      title: nameOf(plugins, feature),
    })),
    tabs: tabsOf(plugins).map((tab) => ({ ...tab, title: nameOf(plugins, tab.feature) })),
  };
};

// What every plugin's layer reads of the window's plugins: their hook handlers, commands and sidebars,
// and the openers the shell runs, now and after each change. A plugin's new handlers reach the hooks
// without a new list of plugins, which would start the tabs' components again.
export const loadedFrom = (
  plugins: Stream.Stream<ReadonlyArray<Plugin>>,
  shell: Stream.Stream<ReadonlyArray<UiPlugin.Ready>>,
  openers: Stream.Stream<ReadonlyArray<UiPlugin.ReadyOpener>> = Stream.empty,
) =>
  Context.make(UiPlugin.Loaded, {
    openers,
    changes: Stream.zipLatest(
      Stream.switchMap(plugins, (list) =>
        Stream.map(handlersIn(list), (handlers) => ({ list, handlers })),
      ),
      shell,
    ).pipe(
      Stream.map(([{ list, handlers }, commands]) => contributionsOf(list, handlers, commands)),
    ),
  });

// The value of a hook that holds an id or null over this list of plugins alone, starting from null, now
// and after each change of a plugin's handlers.
export const idsIn = (hook: UiHook.Hook<string | null>, plugins: ReadonlyArray<Plugin>) =>
  Stream.unwrap(Effect.map(hook.runner, (run) => run(Stream.succeed(null)))).pipe(
    Stream.provideContext(loadedFrom(Stream.succeed(plugins), Stream.succeed([]))),
  );

// loadedFrom over the commands and openers the shell hands to the plugins. A markdown level and a link
// each run a hook, so a conversation reads its changes thousands of times: one fiber in the layer's
// scope merges the plugins' streams, and every reader gets what that fiber last held and then each
// change.
export const loadedFromShell = (plugins: Stream.Stream<ReadonlyArray<Plugin>>) =>
  Effect.gen(function* () {
    const { openers, changes } = Context.get(
      loadedFrom(
        plugins,
        SubscriptionRef.changes(yield* ShellCommands),
        SubscriptionRef.changes(yield* ShellOpeners),
      ),
      UiPlugin.Loaded,
    );
    const latest = yield* SubscriptionRef.make<UiPlugin.Contributions | undefined>(undefined);
    yield* Stream.runForEach(changes, (next) => SubscriptionRef.set(latest, next)).pipe(
      Effect.forkScoped({ startImmediately: true }),
    );
    return Context.make(UiPlugin.Loaded, {
      openers,
      changes: SubscriptionRef.changes(latest).pipe(Stream.filter(Predicate.isNotUndefined)),
    });
  });
