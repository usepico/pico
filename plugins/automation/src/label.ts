import * as Effect from "effect/Effect";
import type { Registration } from "./registration.ts";
import { oneLine } from "./text.ts";

// The label of an execution of the registration, saved with it. A label function that throws or answers
// no text gives null and a log line; text of whitespace only is null as well.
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
      return refuse(`threw ${error instanceof Error ? error.message : String(error)}`);
    }
  });
