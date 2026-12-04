import * as Context from "effect/Context";
import type { PluginId, Rule } from "@pico/plugin-api";
import type { Started } from "./startup.ts";

export class HookOrders extends Context.Service<
  HookOrders,
  {
    readonly context: ReadonlyArray<PluginId>;
    readonly actionCall: ReadonlyArray<{ readonly plugin: PluginId; readonly rule: Rule }>;
  }
>()("@pico/core/HookOrders") {}

export const hookOrders = (started: Started): Context.Context<HookOrders> =>
  Context.make(HookOrders, {
    context: started.context.map(({ owner }) => owner),
    actionCall: started.actionCall.map(({ owner, rule }) => ({ plugin: owner, rule })),
  });
