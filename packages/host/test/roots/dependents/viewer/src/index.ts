import * as Effect from "effect/Effect";
import { Plugin } from "@pico/plugin-api";
import { Browser } from "../../../defaults/browser/src/api.ts";

const Viewer = Plugin.api("test/viewer", {});

export default Plugin.define(Viewer, {
  requires: [Browser],
  setup: () => Effect.logInfo(`${Viewer.id} set up`),
});
