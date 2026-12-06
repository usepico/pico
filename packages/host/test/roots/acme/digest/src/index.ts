import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";

const Digest = Plugin.api("acme/digest", {});

export default Plugin.define(Digest, {
  requires: [Plugin.api("acme/notes", {})],
  setup: () => Effect.logInfo(`${Digest.id} set up`),
});
