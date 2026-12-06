import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Pong = Plugin.api("acme/pong", {});

export default Plugin.define(Pong, {
  requires: [Plugin.api("acme/ping", {})],
  setup: () => Effect.logInfo(`${Pong.id} set up`),
});
