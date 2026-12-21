import type * as Layer from "effect/Layer";
import type * as Feature from "effect/ui/Feature";
import type { Daemon } from "./daemon.ts";

export interface UiModule {
  readonly layer: Layer.Layer<unknown, never, Daemon>;
  readonly tabs: ReadonlyArray<Feature.Any>;
}
