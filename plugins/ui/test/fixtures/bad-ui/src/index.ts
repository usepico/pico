import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";

const BadUiApi = Plugin.api("acme/bad-ui", {});

export default Plugin.define(BadUiApi, {
  defaultEnabled: false,
  setup: () => Effect.void,
});
