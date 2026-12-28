import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { RelayUiApi } from "./api.ts";

export const relayUi = Plugin.define(RelayUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default relayUi;
