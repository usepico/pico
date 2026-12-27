import type * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import type { Started } from "@usepico/page-build/page";
import { daemonPlugin } from "./restart.ts";

const daemonPackage = "@usepico/daemon";

export const builtinPackages = [daemonPackage];

export const builtins = (
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  switching: Effect.Effect<Host.Switching>,
): ReadonlyArray<Host.HostPlugin> => [
  {
    package: daemonPackage,
    description: "Restarts pico and turns plugins on and off in pico.toml.",
    definition: daemonPlugin(restart, started, switching),
  },
];
