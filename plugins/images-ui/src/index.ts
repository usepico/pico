import * as Effect from "effect/Effect";
import { ImagesApi } from "@usepico/images/api";
import { Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { ImagesUiApi } from "./api.ts";

export const imagesUi = Plugin.define(ImagesUiApi, {
  requires: [UiApi, ImagesApi],
  setup: () => Effect.succeed({}),
});

export default imagesUi;
