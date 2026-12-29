import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

// Outlasts the kernel's ten second setup limit, which cannot interrupt it, and then fails.
export default Plugin.define(Plugin.api("pico/profiles", {}), {
  setup: () =>
    Effect.uninterruptible(Effect.andThen(Effect.sleep("12 seconds"), Effect.fail("too late"))),
});
