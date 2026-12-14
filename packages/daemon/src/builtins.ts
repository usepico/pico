import type * as Host from "@pico/host";
import loop from "@pico/plugin-loop";
import models from "@pico/plugin-models";
import server from "@pico/plugin-server";
import tools from "@pico/plugin-tools";
import transcript from "@pico/plugin-transcript";

export const builtins: ReadonlyArray<Host.HostPlugin> = [
  { package: "@pico/plugin-transcript", definition: transcript },
  { package: "@pico/plugin-models", definition: models },
  { package: "@pico/plugin-loop", definition: loop },
  { package: "@pico/plugin-tools", definition: tools },
  { package: "@pico/plugin-server", definition: server },
];
