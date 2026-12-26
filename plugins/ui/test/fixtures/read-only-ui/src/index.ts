import * as Effect from "effect/Effect";
import { ComposerUiApi } from "@usepico/composer-ui/api";
import { Plugin } from "@usepico/kernel-api";

const Api = Plugin.api("acme/read-only-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [ComposerUiApi],
  setup: () => Effect.void,
});
