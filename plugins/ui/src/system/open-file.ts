import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface OpenFile {
  // Opens the file at an absolute path in the system's default app for it, or shows it in its folder when the
  // system would run it as a program. Fails with one readable reason: the file is gone, it is no file, or the
  // system could not open it.
  readonly open: (path: string) => Effect.Effect<"opened" | "shown-in-folder", string>;
}

// The system's way to open a file, null in a shell that has none, such as the phone app.
export const OpenFile = Context.Reference<OpenFile | null>("pico/ui/OpenFile", {
  defaultValue: () => null,
});
