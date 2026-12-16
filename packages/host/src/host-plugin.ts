import type * as Schema from "effect/Schema";
import type * as Kernel from "@usepico/kernel";

export interface HostPlugin {
  readonly package: string;
  readonly definition: Kernel.Enabled["definition"] & {
    readonly defaultEnabled: boolean;
    readonly settings: Schema.Codec<unknown, unknown> | undefined;
  };
}
