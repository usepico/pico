import * as Option from "effect/Option";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Schema from "effect/Schema";
import { SessionId } from "@usepico/transcript/api";
import type { Workspace } from "@usepico/workspaces/api";

const AskState = Schema.Literals(["open", "choosing", "chosen", "withdrawn"]);

// The composer's ask for a workspace: open while the user may still pick or make one, choosing while the pick
// is written to the draft, then chosen or withdrawn, which the composer is told as the answer. It belongs to
// the session it was made in.
export const Ask = Schema.Struct({ id: Schema.Int, state: AskState, session: SessionId });
export type Ask = typeof Ask.Type;

export const askOf = ($: {
  readonly model: { readonly ask: Ask | null };
  readonly props: { readonly session: SessionId };
}) => ($.model.ask?.session === $.props.session ? $.model.ask : null);

export const answerOf = (ask: Ask | null) =>
  ask?.state === "chosen" || ask?.state === "withdrawn"
    ? { answer: { ask: ask.id, outcome: ask.state } }
    : {};

export const endedAs = (ask: Ask | null, state: Ask["state"], from: ReadonlyArray<Ask["state"]>) =>
  ask !== null && from.includes(ask.state) ? { ask: { ...ask, state } } : {};

// What the list of workspaces means for an open ask: a failure with no earlier list withdraws it. An empty list
// leaves it open, as the menu has No workspace and New workspace… for it.
export const decided = (
  ask: Ask | null,
  list: AsyncResult.AsyncResult<ReadonlyArray<Workspace>, unknown>,
) => {
  if (ask?.state !== "open" || Option.isSome(AsyncResult.value(list))) return {};
  return AsyncResult.isFailure(list) ? endedAs(ask, "withdrawn", ["open"]) : {};
};
