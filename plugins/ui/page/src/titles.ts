import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import type { UiPlugin } from "@usepico/ui/client";
import type { Plugin } from "./service/plugins.ts";
import { identityOf, type Tab } from "./tab.ts";

// A title of a loaded plugin, with all its stream needs.
export interface OwnTitle {
  readonly key: string;
  readonly of: string | ((props: unknown) => Stream.Stream<string, unknown>);
}

// A mark of a loaded plugin, with all its stream needs.
export interface OwnMark {
  readonly key: string;
  readonly of: (props: unknown) => Stream.Stream<UiPlugin.Unsaved | null, unknown>;
}

type LoadedPlugin = Extract<Plugin, { readonly _tag: "Loaded" }>;

const ownerOf = (plugins: ReadonlyArray<Plugin>, feature: string) =>
  plugins.flatMap((plugin) =>
    plugin._tag === "Loaded" && feature.startsWith(`${plugin.plugin}/`) ? [plugin] : [],
  )[0];

const titleOf = (owner: ReturnType<typeof ownerOf>, feature: string) =>
  owner?.titles.find(({ key }) => key === `feature/${feature}`);

const loading = "Loading…";

const orElse = (title: string, name: string) => (title.trim() === "" ? name : title);

// What the menus call a Feature: its title when that is a string, or its name.
export const nameOf = (plugins: ReadonlyArray<Plugin>, feature: string) => {
  const of = titleOf(ownerOf(plugins, feature), feature)?.of;
  return orElse(typeof of === "string" ? of : "", feature);
};

interface Followed {
  readonly tab: Tab;
  // The plugin and what the tab shows, which one run of a stream is for; null before the first.
  key: string | null | undefined;
  markKey: string | null | undefined;
  titled: boolean;
}

// Runs body, which needs the plugin's layer, while it is open.
const holding = (owner: LoadedPlugin, body: Effect.Effect<void, never, Scope.Scope>) =>
  Effect.scoped(Effect.flatMap(owner.hold, (held) => (held ? body : Effect.void)));

// Tells show the title of each tab, now and after each change, as the plugin that owns its Feature gives it,
// or what nameless makes of the Feature's name when that gives none. A tab with a saved title keeps it until
// then. Tells mark its mark in the same way, and null when the plugin gives none, fails or has left.
export const makeTabTitles = (
  show: (id: string, title: string) => void,
  mark: (id: string, mark: UiPlugin.Unsaved | null) => void,
  nameless: (feature: string) => string = (feature) => feature,
) =>
  Effect.gen(function* () {
    // A run under the id of a tab ends the one before it.
    const run = yield* FiberMap.makeRuntime<never, string>();
    const markRun = yield* FiberMap.makeRuntime<never, string>();
    const tabs = new Map<string, Followed>();
    let plugins: ReadonlyArray<Plugin> | undefined;

    const waiting = (id: string, entry: Followed) =>
      Effect.delay(
        Effect.sync(() => !entry.titled && show(id, loading)),
        "200 millis",
      );

    const follow = (id: string, entry: Followed) => {
      if (plugins === undefined) {
        run(id, waiting(id, entry));
        return;
      }
      const { feature, props } = entry.tab;
      const owner = ownerOf(plugins, feature);
      const key = owner && `${owner.id} ${identityOf(entry.tab)}`;
      if (entry.key === key) return;
      entry.key = key;
      const title = titleOf(owner, feature);
      const name = nameless(feature);
      const tell = (title: string) => {
        entry.titled = true;
        show(id, orElse(title, name));
      };
      const of = title?.of;
      if (owner === undefined || typeof of !== "function") {
        run(id, Effect.void);
        if (owner !== undefined || !entry.titled) tell(typeof of === "string" ? of : name);
        return;
      }
      let told = false;
      const titles = Stream.suspend(() => of(props)).pipe(
        Stream.runForEach((each) =>
          Effect.sync(() => {
            told = true;
            tell(each);
          }),
        ),
        Effect.catchCause((cause) =>
          Effect.logWarning(`the title ${owner.plugin} gives ${feature} failed`, cause),
        ),
        Effect.andThen(Effect.sync(() => !told && tell(name))),
      );
      run(id, holding(owner, Effect.andThen(Effect.forkScoped(waiting(id, entry)), titles)));
    };

    const followMark = (id: string, entry: Followed) => {
      if (plugins === undefined) return;
      const { feature, props } = entry.tab;
      const owner = ownerOf(plugins, feature);
      const key = owner && `${owner.id} ${identityOf(entry.tab)}`;
      if (entry.markKey === key) return;
      entry.markKey = key;
      const of = owner?.marks.find((each) => each.key === `feature/${feature}`)?.of;
      if (owner === undefined || of === undefined) {
        markRun(id, Effect.void);
        mark(id, null);
        return;
      }
      const marks = Stream.suspend(() => of(props)).pipe(
        Stream.runForEach((each) => Effect.sync(() => mark(id, each))),
        Effect.catchCause((cause) =>
          Effect.andThen(
            Effect.logWarning(`the mark ${owner.plugin} gives ${feature} failed`, cause),
            Effect.sync(() => mark(id, null)),
          ),
        ),
      );
      markRun(id, holding(owner, marks));
    };

    return {
      show: (id: string, tab: Tab, saved = "") => {
        const titled = saved.trim() !== "" && saved !== loading;
        const entry: Followed = { tab, key: null, markKey: null, titled };
        tabs.set(id, entry);
        follow(id, entry);
        followMark(id, entry);
      },
      showPlugins: (list: ReadonlyArray<Plugin>) => {
        plugins = list;
        for (const [id, entry] of tabs) {
          follow(id, entry);
          followMark(id, entry);
        }
      },
      keepOnly: (live: (id: string) => boolean) => {
        for (const id of tabs.keys())
          if (!live(id)) {
            tabs.delete(id);
            run(id, Effect.void);
            markRun(id, Effect.void);
            mark(id, null);
          }
      },
    };
  });
