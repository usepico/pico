import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type HandlerServices, Hooks, type PluginId, Rule } from "@pico/plugin-api";
import type { Startup } from "./startup.ts";

export const hooksFor = (
  owner: PluginId,
  register: Startup["register"],
  services: () => Context.Context<HandlerServices>,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      context: (hook, options) =>
        register.context({ owner, hook, options: options ?? {}, services: services() }),
      actionCall: {
        on: (rule, handler, options) =>
          Schema.decodeEffect(Rule)(rule).pipe(
            Effect.catch((error) =>
              Effect.die(
                `${owner} registered an action.call rule that does not decode: ${error.message}`,
              ),
            ),
            Effect.flatMap((decoded) =>
              register.actionCall({
                owner,
                rule: decoded,
                handler,
                options: options ?? {},
                services: services(),
              }),
            ),
          ),
      },
      run: () => Effect.die("Hooks.run arrives with the first plugin-defined hook"),
      on: () => Effect.die("Hooks.on arrives with the first plugin-defined hook"),
    }),
  );
