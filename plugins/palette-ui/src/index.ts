import * as Effect from "effect/Effect";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { PaletteUiApi } from "./api.ts";

export const paletteUi = Plugin.define(PaletteUiApi, {
  requires: [UiApi],
  setup: () => Effect.succeed({}),
});

export default paletteUi;
