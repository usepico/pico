import * as Context from "effect/Context";
import type * as Stream from "effect/Stream";
import type { Stage } from "@usepico/kernel-api";

export interface Placed {
  readonly plugin: string;
  readonly hook: string;
  readonly stage: Stage;
  readonly run: (value: unknown) => unknown;
}

export interface Contributions {
  readonly features: ReadonlySet<string>;
  readonly handlers: ReadonlyArray<Placed>;
}

export class Loaded extends Context.Service<
  Loaded,
  { readonly changes: Stream.Stream<Contributions> }
>()("pico/ui/Loaded") {}
