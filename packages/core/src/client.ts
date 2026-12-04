import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import {
  ActionName,
  type Call,
  type Caller,
  CallId,
  type CallOptions,
  type Outcome,
  type SessionId,
} from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";
import type { ActionsState } from "./actions.ts";
import { linked, rootLink } from "./call-chain.ts";
import { closestNames } from "./closest-names.ts";
import { failure, invoke } from "./invoke.ts";

export class Client extends Context.Service<
  Client,
  {
    readonly call: (
      action: string,
      input: Schema.Json,
      options?: CallOptions & { readonly session?: SessionId },
    ) => Effect.Effect<Outcome>;
  }
>()("@pico/core/Client") {}

const by: Caller = { _tag: "Client" };

const isActionName = Schema.is(ActionName);

const unknownName = (action: string, names: ReadonlyArray<string>): Outcome => {
  const closest = closestNames(action, names);
  return failure(
    "invalid",
    closest.length === 0
      ? `unknown action ${action}`
      : `unknown action ${action}; closest: ${closest.join(", ")}`,
  );
};

export const client = (
  state: Pick<ActionsState, "registry" | "concluding">,
  actionCall: ReadonlyArray<Registration>,
): Context.Context<Client> => {
  let last = 0;
  return Context.make(
    Client,
    Client.of({
      call: (action, input, options) =>
        Effect.gen(function* () {
          const entry = isActionName(action) ? state.registry.get(action) : undefined;
          if (entry === undefined) return unknownName(action, [...state.registry.keys()]);
          const id = CallId.make(`client-${++last}`);
          const link = yield* rootLink(id, by, state.concluding);
          const call: Call = {
            id,
            action: entry.action.name,
            session: options?.session,
            by,
            root: by,
          };
          return yield* linked(
            link,
            call.action,
            invoke(entry, actionCall, { call, link, input, options }, () => Effect.void),
          );
        }),
    }),
  );
};
