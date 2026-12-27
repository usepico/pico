import type * as Kernel from "@usepico/kernel";

export interface HostPlugin {
  readonly package: string;
  readonly definition: Kernel.Enabled["definition"] & {
    readonly defaultEnabled: boolean;
  };
}
