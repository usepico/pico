import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { Action, Plugin } from "@usepico/kernel-api";

export class Restart extends Schema.TaggedError<Restart, { readonly brand: unique symbol }>()(
  "Restart",
  {},
) {}

const Restarting = Schema.TaggedStruct("Restarting", {});

export const DaemonApi = Plugin.api("pico/daemon", {
  actions: {
    restart: Action.command({
      description:
        "Restart the pico daemon. Answers Restarting, then the daemon shuts down every plugin, which ends every open call and subscription and closes every client connection, and exits with code 3. pico-launcher then starts the home's current version again at once; a daemon that pico-launcher did not start stays stopped. The daemon restarts once however often this is called; a call made while it already shuts down may end interrupted or lose its connection instead of answering Restarting.",
      output: Restarting,
    }),
  },
});

export const daemonPlugin = (restart: Effect.Effect<void>) =>
  Plugin.define(DaemonApi, {
    setup: () =>
      Effect.succeed({
        restart: { run: () => Effect.as(restart, Restarting.make({})) },
      }),
  });
