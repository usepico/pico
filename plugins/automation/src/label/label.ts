import * as Effect from "effect/Effect";
import type { Registration } from "../registration.ts";
import { oneLine } from "./text.ts";

// A thrown value may have no text: Object.create(null) has no toString, and a getter may throw.
const described = (error: unknown) => {
  try {
    return oneLine(error instanceof Error ? error.message : String(error));
  } catch {
    return "a value that has no text";
  }
};

export const labelOf = (registration: Registration | undefined, payload: object, id: string) =>
  Effect.suspend(() => {
    const label = registration?.label;
    if (label === undefined) return Effect.succeed(null);
    const refuse = (why: string) =>
      Effect.as(Effect.logWarning(`${id} has no label: its label function ${why}`), null);
    try {
      const text = label(payload);
      if (typeof text !== "string") return refuse(`answered ${typeof text}, not text`);
      const line = oneLine(text);
      return Effect.succeed(line === "" ? null : line);
    } catch (error) {
      return refuse(`threw: ${described(error)}`);
    }
  });
