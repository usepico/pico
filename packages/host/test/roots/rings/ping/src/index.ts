import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Ping = Plugin.api("acme/ping", {});

export default Plugin.define(Ping, {
  requires: [Plugin.api("acme/pong", {})],
  setup: () => Effect.logInfo(`${Ping.id} set up`),
});
