import * as Effect from "effect/Effect";
import { Hooks, Plugin, PluginId, type Seq, type SessionId } from "@pico/plugin-api";

const Counting = Plugin.api("test/counting", {});
const key = PluginId.make("test/counting");

export const counting = () => {
  const inits: Array<SessionId> = [];
  const entries: Array<Seq> = [];
  return {
    inits,
    entries,
    plugin: Plugin.define(Counting, {
      setup: () =>
        Hooks.context({
          init: (context) =>
            Effect.sync(() => {
              inits.push(context.session.id);
              return { ...context, state: { ...context.state, [key]: 0 } };
            }),
          entry: (context, entry) =>
            Effect.sync(() => {
              entries.push(entry.seq);
              const applied = context.state[key];
              return {
                ...context,
                state: { ...context.state, [key]: typeof applied === "number" ? applied + 1 : 1 },
              };
            }),
        }),
    }),
  };
};
