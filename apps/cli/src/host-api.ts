import * as Effect from "effect/Effect";

// Plugin.api derives each action's input JSON Schema as @pico/host/api loads, about 6 ms that call,
// subscribe and daemon info do not need to pay.
export const hostApi = Effect.promise(() => import("@pico/host/api"));
