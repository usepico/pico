import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";

const Api = Plugin.api("acme/side-preset-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [UiApi],
  setup: () => Effect.void,
});
