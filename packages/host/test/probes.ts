import type * as Context from "effect/Context";
import type * as Exit from "effect/Exit";
import type { ActionFailed, HandlerServices } from "@pico/plugin-api";

export interface Probed {
  readonly services: Context.Context<HandlerServices>;
  readonly listed: Exit.Exit<unknown, ActionFailed>;
  readonly got: Exit.Exit<unknown, ActionFailed>;
}

const waiting = <A>() => {
  const byDir = new Map<string, PromiseWithResolvers<A>>();
  return (dir: string): PromiseWithResolvers<A> => {
    const known = byDir.get(dir);
    if (known !== undefined) return known;
    const made = Promise.withResolvers<A>();
    byDir.set(dir, made);
    return made;
  };
};

export const probedAt = waiting<Probed>();

export const offeredAt = waiting<ReadonlyArray<string>>();
