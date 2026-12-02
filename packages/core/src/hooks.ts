import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { type HandlerServices, Hooks, type PluginId, Rule } from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";

export const hooksFor = (
  owner: PluginId,
  register: (registration: Registration) => Effect.Effect<void>,
  services: () => Context.Context<HandlerServices>,
): Context.Context<Hooks> =>
  Context.make(
    Hooks,
    Hooks.of({
      context: () => Effect.die("Hooks.context arrives with the Context PR"),
      actionCall: {
        on: (rule, handler, options) =>
          Schema.decodeEffect(Rule)(rule).pipe(
            Effect.catch((error) =>
              Effect.die(
                `${owner} registered an action.call rule that does not decode: ${error.message}`,
              ),
            ),
            Effect.flatMap((decoded) =>
              register({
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
