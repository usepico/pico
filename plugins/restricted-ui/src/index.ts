import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { RestrictedUiApi } from "./api.ts";

export const restrictedUi = Plugin.define(RestrictedUiApi, {
  defaultEnabled: false,
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default restrictedUi;
