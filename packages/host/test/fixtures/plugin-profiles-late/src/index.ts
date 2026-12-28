import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

// Outlasts the kernel's one second setup limit, which cannot interrupt it, and then fails.
export default Plugin.define(Plugin.api("pico/profiles", {}), {
  setup: () =>
    Effect.uninterruptible(Effect.andThen(Effect.sleep("1500 millis"), Effect.fail("too late"))),
});
