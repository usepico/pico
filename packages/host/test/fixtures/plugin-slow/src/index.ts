import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

export default Plugin.define(Plugin.api("test/slow", {}), {
  setup: () => Effect.sleep("900 millis"),
});
