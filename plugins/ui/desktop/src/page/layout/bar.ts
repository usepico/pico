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
        if (features.length === ids.size && features.every((feature) => ids.has(idOf(feature))))
          return;
        ids = new Set(features.map(idOf));
        end.replaceChildren(...features.map((feature) => roots.elementOf(idOf(feature))));
        yield* Effect.forEach(features, (feature) =>
          roots.show(idOf(feature), { feature, props: {} }),
        );
        changed();
      }),
  };
};
