import * as Context from "effect/Context";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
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
      "The id of what answers when the desktop window is asked for a new tab, from the + of a Panel or Mod+T, or null for the window's own menu of what to open. The value starts as null. Handlers run by stage, then by plugin name, and the last value wins. A handler that throws or returns a value other than a string or null is skipped. At each click the window gives the request to the components that listen for the id through NewTabRequests and shows no menu, and it shows the menu when the value is null or no component listens for it at that moment. A request is given to each stream that is running and is not kept for one that starts later. A request's `panel` is opaque and names one Panel until it closes. The phone app never asks.",
    value: Schema.NullOr(Schema.String),
    onFailure: "skip",
  }),
);

// What a component listens with: requests(id) emits each new-tab request made while the NewTab hook names
// id, to every stream of it that is running, and never emits where the shell has no + to ask from.
export const NewTabRequests = Context.Reference<(id: string) => Stream.Stream<NewTabRequest>>(
  "pico/ui/NewTabRequests",
  { defaultValue: () => () => Stream.never },
);
