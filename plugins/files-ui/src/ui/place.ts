import { isMod } from "@usepico/ui/client";

export const placeFor = <P extends "replace" | "tab">(
  keys: { readonly ctrl: boolean; readonly meta: boolean },
  plain: P,
) => (isMod(keys) ? ("beside" as const) : keys.ctrl ? undefined : plain);
