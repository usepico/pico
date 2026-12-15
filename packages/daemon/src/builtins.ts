import type * as Effect from "effect/Effect";
import type * as Host from "@pico/host";
import files from "@pico/plugin-files";
import loop from "@pico/plugin-loop";
import models from "@pico/plugin-models";
import server from "@pico/plugin-server";
import tools from "@pico/plugin-tools";
import transcript from "@pico/plugin-transcript";
import { daemonPlugin } from "./restart.ts";

export const builtins = (restart: Effect.Effect<void>): ReadonlyArray<Host.HostPlugin> => [
  { package: "@pico/daemon", definition: daemonPlugin(restart) },
  { package: "@pico/plugin-transcript", definition: transcript },
  { package: "@pico/plugin-models", definition: models },
  { package: "@pico/plugin-loop", definition: loop },
  { package: "@pico/plugin-tools", definition: tools },
  { package: "@pico/plugin-files", definition: files },
  { package: "@pico/plugin-server", definition: server },
];
