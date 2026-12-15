import type * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import { daemonPlugin } from "./restart.ts";

export const builtins = (restart: Effect.Effect<void>): ReadonlyArray<Host.HostPlugin> => [
  { package: "@usepico/daemon", definition: daemonPlugin(restart) },
];
