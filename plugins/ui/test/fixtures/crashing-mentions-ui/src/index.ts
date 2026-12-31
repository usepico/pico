import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { MentionsUiApi } from "@usepico/mentions-ui/api";
import { UiApi } from "@usepico/ui/api";

export default Plugin.define(Plugin.api("acme/crashing-mentions-ui", {}), {
  defaultEnabled: false,
  requires: [UiApi, MentionsUiApi],
  setup: () => Effect.succeed({}),
});
