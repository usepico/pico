import { isMod } from "@usepico/ui/client";

// beside with Mod, else the place plain gives. A Mac's Control+click is a right click and opens nothing.
export const placeFor = <P extends "replace" | "tab">(
  keys: { readonly ctrl: boolean; readonly meta: boolean },
  plain: P,
) => (isMod(keys) ? ("beside" as const) : keys.ctrl ? undefined : plain);
