import { Plugin } from "@usepico/kernel-api";

export const UiApi = Plugin.api("pico/ui", {});

export { Theme } from "./theme.ts";
