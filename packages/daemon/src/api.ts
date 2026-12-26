import * as Duration from "effect/Duration";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";
import { Started } from "@usepico/page-build/page";

export const Restarting = Schema.TaggedStruct("Restarting", {});

export const DaemonApi = Plugin.api("pico/daemon", {
  actions: {
    restart: Action.command({
      description:
        "Restart the pico daemon: answer Restarting, then shut every plugin down, which ends every open call, subscription and client connection, and exit with code 3, so pico-launcher starts the home's current version again; a daemon pico-launcher did not start stays stopped. However often it is called, the daemon restarts once; a call made while it shuts down may end interrupted instead of answering.",
      output: Restarting,
    }),
    plugins: Action.query({
      description:
        "Answers what this start of the daemon made of each plugin, pico's own and the user's: whether it is on, or why it is off and whether that is a problem rather than a choice in pico.toml or of the plugin itself. page is the id of the page this start built for pico's windows, which stays the same as long as pico and what the page is built from do; a window that shows another one opens it again. A call waits until every plugin has started and that page is the one a window opens, so a plugin's setup must not call this.",
      output: Started,
      // As long as pico-launcher gives a start to become ready.
      timeout: Duration.seconds(90),
    }),
  },
});
