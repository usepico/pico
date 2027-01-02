import type { LoopApi } from "@usepico/loop/api";
import type { Seq } from "@usepico/transcript/api";
import type { Mark } from "./api.ts";

type State = (typeof LoopApi.actions.states.output.Type)[number];

export const markOf = (state: State, readThrough: Seq): Mark | null => {
  if (state.archived) return null;
  if (state.needsUser) return "needs you";
  if (state.paused) return "paused";
  if (state.running) return "running";
  if (state.end === null || state.end.seq <= readThrough) return null;
  switch (state.end.tag) {
    case "Failed":
      return "failed";
    case "Interrupted":
      return null;
    default:
      return "unread";
  }
};
