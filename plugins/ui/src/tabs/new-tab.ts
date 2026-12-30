import * as Schema from "effect/Schema";
import { bind, define } from "../hook.ts";
import type { PanelId } from "./panel.ts";

export interface NewTabRequest {
  readonly panel: PanelId;
  readonly at: {
    readonly left: number;
    readonly top: number;
    readonly width: number;
    readonly height: number;
  };
}

export const NewTab = bind(
  "pico/ui",
  "new-tab",
  define({
    description:
      "The id of the picker that answers when the desktop window is asked for a new tab, from the + of a Panel or Mod+T, or null for the window's own menu of what to open. The value starts as null. Handlers run by stage, then by plugin name, and the last value wins. The window reads the value at the click: if a loaded plugin offers a picker with that id, it runs that picker for the Panel and shows no menu, and otherwise it shows the menu. A handler that throws or returns a value other than a string or null is skipped. The phone app never asks.",
    value: Schema.NullOr(Schema.String),
    onFailure: "skip",
  }),
);
