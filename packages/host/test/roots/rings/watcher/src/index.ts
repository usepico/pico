import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Watcher = Plugin.api("acme/watcher", {});

export default Plugin.define(Watcher, {
  requires: [Plugin.api("acme/ping", {})],
  setup: () => Effect.logInfo(`${Watcher.id} set up`),
});
