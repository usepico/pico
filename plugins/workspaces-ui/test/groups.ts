import type { UiHook } from "@usepico/ui/client";
import { type Group, WorkspacesUi } from "../src/api.ts";

export const plugin = (name: string, ...hooks: ReadonlyArray<UiHook.Handler>) => ({ name, hooks });

export const extend = (handler: (all: ReadonlyArray<Group>) => ReadonlyArray<Group>) =>
  WorkspacesUi.hooks.groups.on("extend", handler);

export const loadedWith = (...plugins: ReadonlyArray<ReturnType<typeof plugin>>) =>
  plugins.map(({ name, hooks }) => ({ api: { name }, hooks }));
