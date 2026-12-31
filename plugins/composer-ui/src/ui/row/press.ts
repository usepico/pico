import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { buttonOf } from "../run.ts";

// What a press of the send button does now, from the composer's own state: null does nothing. A press of Stopping
// stops a run already being stopped, which StopRun answers by doing nothing.
export const pressOf = ($: {
  readonly props: { readonly session: SessionId };
  readonly model: {
    readonly open: { readonly watched: SessionId; readonly run: Seq } | null;
    readonly away: boolean;
  };
  readonly reads: { readonly draft: Draft; readonly stop: string | null | undefined };
}): "Send" | "Stop" | null => {
  const { open, away } = $.model;
  const { session } = $.props;
  const run = open?.watched === session ? open.run : null;
  const button = buttonOf($.reads.draft, run, $.reads.stop === null ? run : null);
  if (button === "Send") return "Send";
  return away ? null : "Stop";
};
