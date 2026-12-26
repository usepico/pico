import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { MarkdownUiApi } from "@usepico/markdown-ui/api";

const Api = Plugin.api("acme/crashing-md-ui", {});

export default Plugin.define(Api, {
  defaultEnabled: false,
  requires: [MarkdownUiApi],
  setup: () => Effect.void,
});
