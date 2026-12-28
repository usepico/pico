import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const Quiet = Plugin.api("acme/quiet", {});

export default Plugin.define(Plugin.api("pico/profiles", {}), {
  requires: [Quiet],
  setup: () => Effect.fail("database is locked"),
});
