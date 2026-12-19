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
        "Restart the pico daemon: answer Restarting, then shut every plugin down, which ends every open call, subscription and client connection, and exit with code 3, so pico-launcher starts the home's current version again; a daemon pico-launcher did not start stays stopped. However often it is called, the daemon restarts once; a call made while it shuts down may end interrupted instead of answering.",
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
