import * as Effect from "effect/Effect";
import * as FiberMap from "effect/FiberMap";
import * as Stream from "effect/Stream";
import type { Plugin } from "./service/plugins.ts";
import { identityOf, type Tab } from "./tab.ts";

const ownerOf = (plugins: ReadonlyArray<Plugin>, feature: string) =>
  plugins.flatMap((plugin) =>
    plugin._tag === "Loaded" && feature.startsWith(`${plugin.plugin}/`) ? [plugin] : [],
  )[0];

const titleOf = (owner: ReturnType<typeof ownerOf>, feature: string) =>
  owner?.titles.find(({ key }) => key === `feature/${feature}`)?.of;

const orElse = (title: string, name: string) => (title.trim() === "" ? name : title);

// What the menus call a Feature: its title where that is one string, or its name.
export const nameOf = (plugins: ReadonlyArray<Plugin>, feature: string) => {
  const title = titleOf(ownerOf(plugins, feature), feature);
  return typeof title === "string" ? orElse(title, feature) : feature;
};

interface Followed {
  readonly tab: Tab;
  // The plugin and what the tab shows, which one run of a stream is for; null before the first.
  key: string | null | undefined;
  titled: boolean;
}

// Tells show the title of each tab, now and after each change, as the plugin that owns its Feature gives it,
// or what nameless makes of the Feature's name when that gives none. A tab that is titled keeps its title
// until then.
export const makeTabTitles = (
  show: (id: string, title: string) => void,
  nameless: (feature: string) => string = (feature) => feature,
) =>
  Effect.gen(function* () {
    // A run under the id of a tab ends the one before it.
    const run = yield* FiberMap.makeRuntime<never, string>();
    const tabs = new Map<string, Followed>();
    let plugins: ReadonlyArray<Plugin> | undefined;

    const waiting = (id: string, entry: Followed) =>
      Effect.delay(
        Effect.sync(() => !entry.titled && show(id, "Loading…")),
        "200 millis",
      );

    const follow = (id: string, entry: Followed) => {
      if (plugins === undefined) {
        run(id, waiting(id, entry));
        return;
      }
      const { feature, props } = entry.tab;
      const owner = ownerOf(plugins, feature);
      const key = owner && `${owner.sha256} ${identityOf(entry.tab)}`;
      if (entry.key === key) return;
      entry.key = key;
      const name = nameless(feature);
      const tell = (title: string) => {
        if (tabs.get(id) !== entry || entry.key !== key) return;
        entry.titled = true;
        show(id, orElse(title, name));
      };
      const title = titleOf(owner, feature);
      if (owner === undefined || typeof title !== "function") {
        run(id, Effect.void);
        if (owner !== undefined || !entry.titled) tell(typeof title === "string" ? title : name);
        return;
      }
      let told = false;
      const titles = Stream.suspend(() => title(props)).pipe(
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
      run(
        id,
        Effect.scoped(
          Effect.flatMap(owner.hold, (held) =>
            held ? Effect.andThen(Effect.forkScoped(waiting(id, entry)), titles) : Effect.void,
          ),
        ),
      );
    };

    return {
      show: (id: string, tab: Tab, { titled }: { readonly titled: boolean }) => {
        const entry: Followed = { tab, key: null, titled };
        tabs.set(id, entry);
        follow(id, entry);
      },
      showPlugins: (list: ReadonlyArray<Plugin>) => {
        plugins = list;
        for (const [id, entry] of tabs) follow(id, entry);
      },
      keepOnly: (live: (id: string) => boolean) => {
        for (const id of tabs.keys())
          if (!live(id)) {
            tabs.delete(id);
            run(id, Effect.void);
          }
      },
    };
  });

export type TabTitles = Effect.Success<ReturnType<typeof makeTabTitles>>;
