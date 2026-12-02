import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import { type HandlerServices, Hooks, type PluginId } from "@pico/plugin-api";
import type { Startup } from "./startup.ts";

export const hooksFor = (
  owner: PluginId,
  startup: Startup,
  services: () => Context.Context<HandlerServices>,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      context: () => Effect.die("Hooks.context arrives with the Context PR"),
      actionCall: {
        on: (rule, handler, options) =>
          Effect.suspend(() =>
            startup.register({
              owner,
              rule,
              handler,
              options: options ?? {},
              services: services(),
            }),
          ),
      },
      run: () => Effect.die("Hooks.run arrives with the first plugin-defined hook"),
      on: () => Effect.die("Hooks.on arrives with the first plugin-defined hook"),
    }),
  );
