import type { Actions } from "./actions.ts";
import type { Hooks } from "./hooks.ts";
import type { Paths } from "./paths.ts";

export type HandlerServices = Paths | Hooks | Actions;
