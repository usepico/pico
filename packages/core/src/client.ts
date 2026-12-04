import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type * as Scope from "effect/Scope";
import * as Stream from "effect/Stream";
import {
  type ActionFailed,
  ActionName,
  type Call,
  type Caller,
  CallId,
  type CallOptions,
  type Outcome,
  type SessionId,
} from "@pico/plugin-api";
import type { Registration } from "./action-call.ts";
import { type ActionsState, raised } from "./actions.ts";
import { linked, rootLink } from "./call-chain.ts";
import { closestNames } from "./closest-names.ts";
import { type Failure, failure, invoke, type Registered } from "./invoke.ts";
import { subscription } from "./subscription.ts";

export class Client extends Context.Service<
  Client,
  {
    readonly call: (
      action: string,
      input: Schema.Json,
      options?: CallOptions & { readonly session?: SessionId },
    ) => Effect.Effect<Outcome>;
    readonly subscribe: (
      action: string,
      input: Schema.Json,
      options?: { readonly session?: SessionId },
    ) => Stream.Stream<Schema.Json, ActionFailed>;
  }
>()("@pico/core/Client") {}

const by: Caller = { _tag: "Client" };

const isActionName = Schema.is(ActionName);

const unknownName = (action: string, names: ReadonlyArray<string>): Failure => {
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
): Effect.Effect<Context.Context<Client>, never, Scope.Scope> =>
  Effect.gen(function* () {
    const shutdown = yield* Deferred.make<void>();
    yield* Effect.addFinalizer(() => Deferred.succeed(shutdown, undefined));
    const cutAtShutdown = Effect.andThen(Deferred.await(shutdown), Effect.interrupt);
    let last = 0;
    const named = (action: string) =>
      isActionName(action) ? state.registry.get(action) : undefined;
    const unknown = (action: string) => unknownName(action, [...state.registry.keys()]);
    const opened = (entry: Registered, session: SessionId | undefined) =>
      Effect.gen(function* () {
        const id = CallId.make(`client-${++last}`);
        const link = yield* rootLink(id, by, state.concluding);
        const call: Call = {
          id,
          action: entry.action.name,
          session,
          by,
          root: by,
        };
        return { call, link };
      });
    return Context.make(
      Client,
      Client.of({
        call: (action, input, options) =>
          Effect.gen(function* () {
            const entry = named(action);
            if (entry === undefined) return unknown(action);
            const { call, link } = yield* opened(entry, options?.session);
            return yield* linked(
              link,
              call.action,
              invoke(entry, actionCall, { call, link, input, options }, () => Effect.void),
            );
          }),
        subscribe: (action, input, options) =>
          Stream.unwrap(
            Effect.gen(function* () {
              const entry = named(action);
              if (entry === undefined) return Stream.fromEffect(raised(unknown(action)));
              const { call, link } = yield* opened(entry, options?.session);
              return subscription(entry, actionCall, { call, link, input });
            }),
          ).pipe(Stream.interruptWhen(cutAtShutdown)),
      }),
    );
  });
