import type * as Effect from "effect/Effect";
import type * as Host from "@pico/host";
import { daemonPlugin } from "./restart.ts";

export const builtins = (restart: Effect.Effect<void>): ReadonlyArray<Host.HostPlugin> => [
  { package: "@pico/daemon", definition: daemonPlugin(restart) },
];
