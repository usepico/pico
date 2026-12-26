import type * as Effect from "effect/Effect";
import type * as Host from "@usepico/host";
import type { Started } from "@usepico/page-build/page";
import { daemonPlugin, type RefuseStart } from "./restart.ts";

export const builtins = (
  restart: Effect.Effect<void>,
  started: Effect.Effect<Started>,
  refuseStart: RefuseStart,
): ReadonlyArray<Host.HostPlugin> => [
  { package: "@usepico/daemon", definition: daemonPlugin(restart, started, refuseStart) },
];
