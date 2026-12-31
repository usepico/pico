import * as Effect from "effect/Effect";
import * as Feature from "effect/ui/Feature";
import { type UiPlugin } from "@usepico/ui/client";
import { Settings } from "../api.ts";

export const openSettings: UiPlugin.Command<"pico/settings-ui/open"> = {
  id: "pico/settings-ui/open",
  label: "Open settings",
  run: Effect.succeed({ feature: Settings[Feature.TypeId].name, props: {}, where: "reveal" }),
};
