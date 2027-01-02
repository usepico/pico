import type { Seq, SessionId } from "@usepico/transcript/api";
import type { Draft } from "@usepico/ui/client";
import { buttonOf } from "../run.ts";

export const pressOf = ($: {
  readonly props: { readonly session: SessionId };
  readonly model: {
    readonly open: {
      readonly watched: SessionId;
      readonly run: Seq;
      readonly paused: boolean;
    } | null;
    readonly away: boolean;
  };
  readonly reads: { readonly draft: Draft; readonly stop: string | null | undefined };
}): "Send" | "Stop" | null => {
  const { open, away } = $.model;
  const { session } = $.props;
  const run = open?.watched === session ? open.run : null;
  const button = buttonOf(
    $.reads.draft,
    run,
    $.reads.stop === null ? run : null,
    open?.paused === true,
  );
  if (button === "Send") return "Send";
  return away ? null : "Stop";
};
