import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { UiPlugin } from "@usepico/ui/client";

// The window's UiPlugin.Loaded with the blocks hook handlers of the given UI plugins.
export const loadedOf = (plugins: ReadonlyArray<UiPlugin.Defined>) =>
  Layer.effect(
    UiPlugin.Loaded,
    Effect.map(
      SubscriptionRef.make<UiPlugin.Contributions>({
        handlers: plugins.flatMap(({ api, hooks }) =>
          hooks.map((handler) => ({ ...handler, plugin: api.name })),
        ),
        commands: [],
        sidebars: [],
        tabs: [],
      }),
      (loaded) => ({ changes: SubscriptionRef.changes(loaded), openers: Stream.never }),
    ),
  );
