import type { Theme } from "@usepico/ui/client";

export type Tokens = typeof Theme.defaults;

export const same = (value: string) => ({ light: value, dark: value });
