import type * as Layer from "effect/Layer";
import type * as Feature from "effect/ui/Feature";
import type { Daemon } from "./daemon.ts";
import type { Layout } from "./layout.ts";

export interface UiModule {
  readonly layer: Layer.Layer<never, never, Daemon | Layout>;
  // The Features the + menu offers. Each must open with no props; other Features open only through
  // Layout.open.
  readonly tabs: ReadonlyArray<Feature.Any>;
}
