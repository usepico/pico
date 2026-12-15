import * as Context from "effect/Context";
import { type Actions, type Call, KernelApi, type PluginName } from "@usepico/kernel-api";
import { actionsFor } from "./actions.ts";
import type { Dispatch } from "./dispatch.ts";
import { kernelFor } from "./kernel.ts";

export interface Caller {
  readonly plugin: PluginName;
  readonly current: Call | undefined;
}

export const callerServices = (
  plugin: { readonly name: PluginName; readonly requires: ReadonlyArray<PluginName> },
  dispatch: Dispatch,
  current: Call | undefined,
): Context.Context<Actions> => {
  const caller = { plugin: plugin.name, current };
  const actions = actionsFor(caller, plugin.requires, dispatch);
  return plugin.requires.includes(KernelApi.name)
    ? Context.merge(actions, kernelFor(caller, dispatch))
    : actions;
};
