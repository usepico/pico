import * as Effect from "effect/Effect";
import * as Feature from "effect/ui/Feature";
import { element } from "@usepico/ui-page/element";
import type { Plugin } from "@usepico/ui-page/front-end";
import type { TabRoots } from "@usepico/ui-page/roots";

const idOf = (feature: string) => `bar:${feature}`;

export const makeBarSlot = (roots: TabRoots, changed: () => void) => {
  const end = element("div", "pico-bar-end");
  let ids = new Set<string>();
  return {
    end,
    has: (id: string) => ids.has(id),
    show: (plugins: ReadonlyArray<Plugin>) =>
      Effect.gen(function* () {
        const features = plugins.flatMap((plugin) =>
          plugin._tag === "Loaded" ? plugin.bar.map((each) => each[Feature.TypeId].name) : [],
        );
        ids = new Set(features.map(idOf));
        const elements = features.map((feature) => roots.elementOf(idOf(feature)));
        for (const child of Array.from(end.children))
          if (!elements.includes(child as HTMLElement)) child.remove();
        // An element that is taken out and put back closes the modal dialog in it, so only the
        // ones out of place move.
        let next: HTMLElement | null = null;
        for (const each of elements.toReversed()) {
          if (each.parentNode !== end || each.nextElementSibling !== next)
            end.insertBefore(each, next);
          next = each;
        }
        yield* Effect.forEach(features, (feature) =>
          roots.show(idOf(feature), { feature, props: {} }),
        );
        changed();
      }),
  };
};
