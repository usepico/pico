import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

export default Plugin.define(Plugin.api("acme/setup-throws", {}), {
  setup: () => Effect.die("the notes database is locked"),
});
