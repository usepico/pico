import type * as Effect from "effect/Effect";
import type * as Core from "@pico/core";

export type BootStep =
  | Core.BootStep
  | { readonly _tag: "ImportDirectory"; readonly dir: string }
  | { readonly _tag: "CheckSettings" };

export type OnBootStep = (step: BootStep) => Effect.Effect<void>;
