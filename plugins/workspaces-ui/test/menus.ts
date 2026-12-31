import type * as Effect from "effect/Effect";
import type { Element as DomElement } from "happy-dom";
import { daemonDouble, sessionId, workspace } from "./tree.ts";

export const s0 = sessionId(0);
export const s1 = sessionId(1);
export const demo = workspace(1, "demo");

export const rowMenu = ["Pin", "Open to the side", "Copy ID", "Archive"];

export type Double = Effect.Success<typeof daemonDouble>;

export const status = (element: DomElement) =>
  element.querySelector('[role="status"]')?.textContent;
export const alert = (element: DomElement) =>
  element.querySelector('nav > div > [role="alert"]')?.textContent;

// The id of a row is that of its tree and the row's own ending, so that two trees in a page share none.
export const rowOf = (n: number) => `[id$="-Session-${sessionId(n)}"]`;
export const headingOf = (id: string) => `[id$="-Workspace-${id}"]`;

export const offline = { _tag: "Offline", reason: "not connected to pico/server yet" } as const;
export const dropped = { ...offline, mayHaveRun: true } as const;
