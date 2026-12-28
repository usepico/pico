import type { Draft } from "@usepico/ui/client";
import type { Entry, Seq } from "@usepico/transcript/api";

// The newest run-start's seq while no run-end follows it: the rule of `running` in pico/loop's states, over
// the entries a window holds.
export const openRun = (entries: ReadonlyArray<Entry>): Seq | null => {
  const start = entries.findLast(({ kind }) => kind === "run-start");
  const end = entries.findLast(({ kind }) => kind === "run-end");
  return start !== undefined && (end === undefined || start.seq > end.seq) ? start.seq : null;
};

export type SendButton = "Send" | "Stop" | "Stopping";

// stopping is the run whose stop the user asked for, which is Stopping until its run-end is held.
export const buttonOf = (draft: Draft, run: Seq | null, stopping: Seq | null): SendButton =>
  run === null || draft.start !== null || draft.text.trim() !== "" || draft.images.length > 0
    ? "Send"
    : stopping === run
      ? "Stopping"
      : "Stop";
