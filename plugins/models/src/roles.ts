import * as Effect from "effect/Effect";
import type { ModelRef } from "@pico/plugin-api";
import { catalogRef } from "./model-name.ts";
import type { Settings } from "./settings.ts";

export const roleModel = (roles: Settings["roles"], role: string): ModelRef =>
  (Object.hasOwn(roles, role) ? roles[role] : undefined) ?? roles.main;

export const wantedModel = (
  roles: Settings["roles"],
  text: string,
): Effect.Effect<ModelRef | string> =>
  text.includes("/") ? catalogRef(text) : Effect.succeed(roleModel(roles, text));
