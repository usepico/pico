import * as Context from "effect/Context";
import type * as Effect from "effect/Effect";

export interface FolderDialog {
  // The absolute path of the folder the user chose, null when they cancelled or a dialog is open already,
  // and why it could not open.
  readonly choose: Effect.Effect<string | null, string>;
}

// The system's folder dialog, null in a shell that has none, such as the phone app.
export const FolderDialog = Context.Reference<FolderDialog | null>("pico/ui/FolderDialog", {
  defaultValue: () => null,
});
