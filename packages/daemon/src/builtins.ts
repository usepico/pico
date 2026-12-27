import type * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import type { Started } from "@usepico/page-build/page";
import { daemonPlugin } from "./restart.ts";

const daemonPackage = "@usepico/daemon";

export const builtinPackages = [daemonPackage];

export const builtins = (
  home: string,
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  switching: Effect.Effect<Host.Switching>,
): ReadonlyArray<Host.HostPlugin> => [
  { package: daemonPackage, definition: daemonPlugin(home, restart, started, switching) },
];
