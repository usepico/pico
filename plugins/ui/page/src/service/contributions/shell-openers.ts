import * as Context from "effect/Context";
import * as Layer from "effect/Layer";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { UiPlugin } from "@usepico/ui/client";

export class ShellOpeners extends Context.Service<
  ShellOpeners,
  SubscriptionRef.SubscriptionRef<ReadonlyArray<UiPlugin.ReadyOpener>>
>()("pico/ui-page/ShellOpeners") {}

export const ShellOpenersLive = Layer.effect(
  ShellOpeners,
  SubscriptionRef.make<ReadonlyArray<UiPlugin.ReadyOpener>>([]),
);
