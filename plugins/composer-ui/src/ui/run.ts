import type { SendState } from "../api.ts";
import type { Draft } from "@usepico/ui/client";
import type { Entry, Seq, SessionId } from "@usepico/transcript/api";

export interface OpenRun {
  readonly session: SessionId;
  readonly run: Seq;
}

// The newest run-start while no run-end follows it: the rule of `running` in pico/loop's states, over the
// entries a window holds. A run-start's seq is global, so it names its run, and its session is the one to stop.
export const openRun = (entries: ReadonlyArray<Entry>): OpenRun | null => {
  const start = entries.findLast(({ kind }) => kind === "run-start");
  const end = entries.findLast(({ kind }) => kind === "run-end");
  return start !== undefined && (end === undefined || start.seq > end.seq)
    ? { session: start.session, run: start.seq }
    : null;
};

// stopping is the run whose stop the user asked for, which is Stopping until its run-end is held. A paused run
// is stopped by its own line in the conversation, and the button sends the message it waits for.
export const buttonOf = (
  draft: Draft,
  run: Seq | null,
  stopping: Seq | null,
  paused: boolean,
): SendState =>
  run === null ||
  paused ||
  draft.start !== null ||
  draft.text.trim() !== "" ||
  draft.images.length > 0
    ? "Send"
    : stopping === run
      ? "Stopping"
      : "Stop";
