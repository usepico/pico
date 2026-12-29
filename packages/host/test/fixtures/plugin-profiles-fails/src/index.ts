import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

export default Plugin.define(Plugin.api("pico/profiles", {}), {
  setup: () => Effect.fail("database is locked"),
});
