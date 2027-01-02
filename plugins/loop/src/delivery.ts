import * as Effect from "effect/Effect";
import { ActionFailed, Actions } from "@usepico/kernel-api";
import { type Seq, type SessionId, TranscriptApi } from "@usepico/transcript/api";
import type { LoopApi } from "./api.ts";
import { newEntry } from "./entry.ts";
import type { SessionState } from "./run/run-marks.ts";

export type Sender = "send" | "notice";

export type Delivery =
  | { readonly _tag: "Join"; readonly start: Seq }
  | { readonly _tag: "Hold" }
  | { readonly _tag: "Start" }
  | { readonly _tag: "Unarchive" }
  | { readonly _tag: "Refuse" };

export const deliveryOf = (state: SessionState, sender: Sender): Delivery => {
  switch (state._tag) {
    case "Open":
      return { _tag: "Join", start: state.start };
    case "Idle":
      return { _tag: "Start" };
    case "Held":
      return sender === "send" ? { _tag: "Start" } : { _tag: "Hold" };
    case "Archived":
      return sender === "send" ? { _tag: "Unarchive" } : { _tag: "Hold" };
    case "Deleting":
      return sender === "send" ? { _tag: "Refuse" } : { _tag: "Hold" };
  }
};

type InputEntry = ReturnType<typeof newEntry.input>;

export const entriesOf = (delivery: Exclude<Delivery, { _tag: "Refuse" }>, input: InputEntry) => {
  switch (delivery._tag) {
    case "Join":
    case "Hold":
      return [input] as const;
    case "Start":
      return [input, newEntry.runStart] as const;
    case "Unarchive":
      return [newEntry.archive(false), input, newEntry.runStart] as const;
  }
};

export const notHeld = (answer: typeof LoopApi.actions.notify.output.Type) =>
  answer._tag === "Held"
    ? Effect.die("pico/loop held a send, which starts a run on a held session")
    : Effect.succeed(answer);

export const startWithin = (session: SessionId, start: Seq | undefined, last: Seq | null) =>
  Effect.gen(function* () {
    if (start === undefined || start <= (last ?? 0)) return { _tag: "Within" } as const;
    if (last === null && (yield* Actions.call(TranscriptApi.actions.session, { session })) === null)
      return { _tag: "NoSession" } as const;
    return yield* ActionFailed.failed(
      `start ${start} is beyond the session's newest entry ${last ?? "(none)"}; pass the seq of the session's newest entry when the work began`,
    );
  });
