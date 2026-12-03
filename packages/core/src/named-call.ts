import * as Effect from "effect/Effect";
import type { ActionSpec, Call, Caller, CallPart, Outcome, SessionId } from "@pico/plugin-api";
import type { ActionsState } from "./actions.ts";
import { linked, rootLink } from "./call-chain.ts";
import { failure, invoke } from "./invoke.ts";

export const callByName = (
  state: Pick<ActionsState, "registry" | "startup">,
  request: { readonly session: SessionId; readonly part: CallPart; readonly by: Caller },
  offered: ReadonlyArray<ActionSpec>,
): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const { session, part, by } = request;
    const entry = state.registry.get(part.action);
    if (entry === undefined) return failure("invalid", `unknown action ${part.action}`);
    if (!offered.some((spec) => spec.name === part.action))
      return failure("invalid", `${part.action} was not offered to the model`);
    const { actionCall } = yield* state.startup.started;
    const link = yield* rootLink(part.id, by);
    const call: Call = { id: part.id, action: part.action, session, by, root: by };
    return yield* linked(
      link,
      part.action,
      invoke(entry, actionCall, { call, link, input: part.input, options: undefined }),
    );
  });
