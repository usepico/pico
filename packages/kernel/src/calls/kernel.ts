import * as Context from "effect/Context";
import { Kernel } from "@usepico/kernel-api";
import type { Caller } from "./caller.ts";
import type { Dispatch } from "./dispatch.ts";

export const kernelFor = (caller: Caller, dispatch: Dispatch): Context.Context<Kernel> =>
  Context.make(
    Kernel,
    Kernel.of({
      call: (name, input, options) => dispatch.call(caller, name, input, options),
      subscribe: (name, input, options) => dispatch.subscribe(caller, name, input, options),
      plugins: dispatch.plugins,
      catalog: dispatch.catalog,
    }),
  );
