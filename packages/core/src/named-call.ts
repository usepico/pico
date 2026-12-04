import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import type { ActionName, ActionSpec, Call, Caller, CallPart, Outcome } from "@pico/plugin-api";
import type { ActionsState } from "./actions.ts";
import { linked, rootLink } from "./call-chain.ts";
import { closestNames } from "./closest-names.ts";
import { failure, invoke, type Registered, settle, type Write } from "./invoke.ts";
import type { RunRef } from "./open-run.ts";

export const offeredEntry = (
  registry: ActionsState["registry"],
  action: ActionName,
  offered: ReadonlyArray<ActionSpec>,
): Result.Result<Registered, Outcome> => {
  const entry = registry.get(action);
  if (entry === undefined) {
    const closest = closestNames(
      action,
      offered.map(({ name }) => name),
    );
    return Result.fail(
      failure(
        "invalid",
        closest.length === 0
          ? `unknown action ${action}`
          : `unknown action ${action}; closest offered: ${closest.join(", ")}`,
      ),
    );
  }
  if (!offered.some((spec) => spec.name === action))
    return Result.fail(failure("invalid", `${action} was not offered to the model`));
  return Result.succeed(entry);
};

export const callByName = <E>(
  state: Pick<ActionsState, "registry" | "startup" | "concluding">,
  request: { readonly run: RunRef; readonly part: CallPart; readonly by: Caller },
  offered: ReadonlyArray<ActionSpec>,
  write: Write<E>,
): Effect.Effect<Outcome, E> =>
  Effect.gen(function* () {
    const { run, part, by } = request;
    const link = yield* rootLink(part.id, by, state.concluding);
    const chosen = offeredEntry(state.registry, part.action, offered);
    if (Result.isFailure(chosen)) return yield* settle(link, write, chosen.failure);
    const { actionCall } = yield* state.startup.started;
    const call: Call = { id: part.id, action: part.action, session: run.session, by, root: by };
    return yield* linked(
      link,
      part.action,
      invoke(
        chosen.success,
        actionCall,
        { call, link, input: part.input, options: undefined, asked: { run, offered } },
        write,
      ),
    );
  });
