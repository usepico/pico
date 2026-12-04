import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { ActionName, type Call, type CallOptions, Delegate, type Outcome } from "@pico/plugin-api";
import type { ActionsState } from "./actions.ts";
import { childOf, type Link, linked } from "./call-chain.ts";
import { type Asked, failure, invoke, type Request, settle, type Write } from "./invoke.ts";
import { offeredEntry } from "./named-call.ts";
import { stillOpen, whileOpen } from "./open-run.ts";
import { outcomeText, resultText } from "./result-text.ts";
import type { Store } from "./store.ts";

type Answer = Effect.Success<ReturnType<Delegate["Service"]["call"]>>;

const isActionName = Schema.is(ActionName);
const isJson = Schema.is(Schema.Json);

const plainCopy = (value: unknown, path: ReadonlyArray<object> = []): unknown => {
  if (typeof value !== "object" || value === null) return value;
  const prototype = Object.getPrototypeOf(value);
  const walked =
    Array.isArray(value) || prototype === null || Object.getPrototypeOf(prototype) === null;
  if (!walked || path.includes(value)) return undefined;
  const inner = [...path, value];
  return Array.isArray(value)
    ? Array.from({ length: value.length }, (_, index) => plainCopy(value[index], inner))
    : Object.fromEntries(
        Object.keys(value).map((key) => [key, plainCopy(Reflect.get(value, key), inner)]),
      );
};

const cutOff = (outcome: Outcome): boolean =>
  outcome._tag === "Failure" && outcome.code === "interrupted";

export const delegates = (
  store: Store["Service"],
  state: Pick<ActionsState, "registry" | "startup">,
) => {
  const text = resultText(state.registry);
  const open = stillOpen(store);
  const guarded = whileOpen(store);
  const answer = (action: ActionName | undefined, outcome: Outcome): Effect.Effect<Answer> =>
    Effect.map(outcomeText(text, action, outcome), (body) => ({ outcome, text: body }));
  const refused = (message: string) => answer(undefined, failure("invalid", message));

  const forModel = (outer: Call, parent: Link, { run, offered }: Asked): Delegate["Service"] => {
    const nestable = offered.filter(({ name }) => state.registry.get(name)?.delegates !== true);
    const attempt = (
      link: Link,
      action: ActionName,
      input: Schema.Json,
      options: CallOptions | undefined,
      write: Write<never>,
    ) =>
      Effect.gen(function* () {
        yield* open(run);
        if (
          state.registry.get(action)?.delegates === true &&
          offered.some(({ name }) => name === action)
        )
          return yield* settle(
            link,
            write,
            failure(
              "invalid",
              `${action} calls actions by name itself, so it cannot be called from inside another call; call the action you want by its own name`,
            ),
          );
        const chosen = offeredEntry(state.registry, action, nestable);
        if (Result.isFailure(chosen)) return yield* settle(link, write, chosen.failure);
        const { actionCall } = yield* state.startup.started;
        const call: Call = {
          id: link.id,
          action,
          session: outer.session,
          by: outer.by,
          root: outer.root,
          parent: outer.id,
        };
        return yield* invoke(chosen.success, actionCall, { call, link, input, options }, write);
      }).pipe(
        Effect.catchTag("RunClosed", () =>
          Effect.succeed(failure("interrupted", `the run ended before ${action} could run`)),
        ),
        Effect.orDie,
      );
    const record =
      (link: Link, action: ActionName, input: Schema.Json): Write<never> =>
      (outcome) =>
        cutOff(outcome)
          ? Effect.void
          : guarded(
              run,
              store.append(run.session, "action-result", {
                _tag: "Nested",
                call: link.id,
                parent: outer.id,
                action,
                input,
                outcome,
              }),
            ).pipe(
              Effect.catchTag("RunClosed", () => Effect.void),
              Effect.orDie,
            );
    return Delegate.of({
      call: (action, input, options) =>
        Effect.gen(function* () {
          if (!isActionName(action)) return yield* refused("Delegate.call needs an action name");
          const copied = Result.try(() => plainCopy(input));
          if (Result.isFailure(copied) || !isJson(copied.success))
            return yield* refused(`${action} rejects its input: it is not JSON`);
          const recorded = copied.success;
          const given = structuredClone(recorded);
          const link = yield* childOf(parent);
          const outcome = yield* linked(
            link,
            action,
            attempt(link, action, given, options, record(link, action, recorded)),
            () => parent.cutOff,
          );
          return yield* answer(action, outcome);
        }),
    });
  };

  return ({ call, link, asked }: Request): Delegate["Service"] =>
    asked === undefined
      ? Delegate.of({ call: () => refused("Delegate needs a call the model made") })
      : forModel(call, link, asked);
};
