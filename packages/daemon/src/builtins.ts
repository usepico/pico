import * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import type { Started } from "@usepico/page-build/page";
import { daemonPlugin } from "./restart.ts";

export const builtins = (
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
): ReadonlyArray<Host.HostPlugin> => [
  { package: "@usepico/daemon", definition: daemonPlugin(restart, started) },
];

export const builtinPackages = builtins(Effect.void, Effect.never).map(({ package: pkg }) => pkg);
