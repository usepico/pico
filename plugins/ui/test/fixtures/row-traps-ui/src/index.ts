import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { ComposerUiApi } from "@usepico/composer-ui/api";

const Api = Plugin.api("acme/row-traps-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [ComposerUiApi],
  setup: () => Effect.void,
});
