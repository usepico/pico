import * as Layer from "effect/Layer";
import { ActionName } from "@usepico/kernel-api";
import { ComposerUi } from "@usepico/composer-ui/api";
import { Theme, UiPlugin } from "@usepico/ui/client";
import { ContextWindowUi, Meter, meterType, warningToken } from "./api.ts";
import { MeterView } from "./ui/meter.ts";
import { usage } from "./ui/usage.ts";

export default UiPlugin.define(ContextWindowUi, {
  features: Meter.toLayer(MeterView).pipe(Layer.provide(usage)),
  hooks: [
    ComposerUi.hooks.controls.on("extend", (controls) => [
      ...controls,
      { type: ActionName.make(meterType) },
    ]),
    Theme.on("extend", (tokens) => ({
      ...tokens,
      [warningToken]: { light: "#a46200", dark: "#f0b04a" },
    })),
  ],
});
