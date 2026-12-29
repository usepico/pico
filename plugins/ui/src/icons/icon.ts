import type * as Html from "effect/ui/html/Html";
import type { iconSet } from "./icon-set.ts";

export interface PluginIcons {}

export type IconName = keyof typeof iconSet | keyof PluginIcons;

const symbolId = (name: string) => `pico-icon-${name}`;

export const icon = <Msg>(
  h: Html.H<Msg>,
  name: IconName,
  ...classes: ReadonlyArray<string | undefined>
) =>
  h.svg
    .class("pico-icon", ...classes)
    .attrs({ viewBox: "0 0 24 24", "aria-hidden": "true" })
    .children(h.use.attr("href", `#${symbolId(name)}`));
