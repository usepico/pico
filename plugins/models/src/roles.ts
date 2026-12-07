import type { ModelRef } from "@pico/plugin-api";
import { parseModelName } from "./model-name.ts";
import type { Settings } from "./settings.ts";

export const roleModel = (roles: Settings["roles"], role: string): ModelRef =>
  (Object.hasOwn(roles, role) ? roles[role] : undefined) ?? roles.main;

export const wantedModel = (roles: Settings["roles"], text: string): ModelRef | string =>
  text.includes("/") ? parseModelName(text) : roleModel(roles, text);
