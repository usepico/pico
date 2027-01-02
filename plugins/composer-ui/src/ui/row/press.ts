import type { SendState } from "../../api.ts";
import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { buttonOf } from "../run.ts";
import type { ShownLine } from "../slot/line.ts";

interface Pressing {
  readonly props: { readonly session: SessionId };
  readonly model: {
    readonly open: { readonly watched: SessionId; readonly run: Seq } | null;
    readonly away: boolean;
  };
  readonly reads: {
    readonly draft: Draft;
    readonly stop: string | null | undefined;
    readonly line: ShownLine;
  };
}

// What the button at the bottom is: the run it could stop is the one of the conversation, so no run is
// open while the window shows another version or a slot. The view and a press both read this.
export const buttonFor = ($: Pressing): SendState => {
  const { open } = $.model;
  const { line } = $.reads;
  const { session } = $.props;
  const run = open?.watched === session && line.live ? open.run : null;
  return buttonOf($.reads.draft, run, $.reads.stop === null ? run : null);
};

export const pressOf = ($: Pressing): "Send" | "Stop" | null => {
  if (buttonFor($) === "Send") return "Send";
  return $.model.away ? null : "Stop";
};
