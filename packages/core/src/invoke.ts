import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type ActionFailed,
  type ActionSpec,
  type Call,
  type CallOptions,
  Delegate,
  type HandlerServices,
  type Outcome,
} from "@pico/plugin-api";
import { decide, type Registration } from "./action-call.ts";
import { CallChain, claim, type Link, timeLimited } from "./call-chain.ts";
import { defectMessage } from "./defect-message.ts";
import { logFailure } from "./log-failure.ts";
import type { RunRef } from "./open-run.ts";
import { withOwnServices } from "./own-services.ts";
import type { Bound } from "./plugin.ts";

export interface Asked {
  readonly run: RunRef;
  readonly offered: ReadonlyArray<ActionSpec>;
}

export interface Request {
  readonly call: Call;
  readonly link: Link;
  readonly input: Schema.Json;
  readonly options: CallOptions | undefined;
  readonly asked?: Asked;
}

export type Registered = { readonly services: Context.Context<HandlerServices> } & (
  | Extract<Bound, { readonly delegates: false }>
  | (Extract<Bound, { readonly delegates: true }> & {
      readonly delegate: (outer: Request) => Delegate["Service"];
    })
);

type Callable = Extract<Registered, { readonly stream: false }>;

export type Failure = Extract<Outcome, { readonly _tag: "Failure" }>;

export type Code = Failure["code"];

type Ending = Outcome | { readonly _tag: "Ended"; readonly exit: Exit.Exit<unknown, ActionFailed> };

export type Write<E> = (outcome: Outcome) => Effect.Effect<unknown, E>;

const actionTimeout = Duration.minutes(10);

export const failure = (code: Code, message: string): Failure => ({
  _tag: "Failure",
  code,
  message,
});

export const handlerFailure = (error: ActionFailed) => failure("failed", error.reason.message);

export const logged = (call: Call, entry: Registered, cause: unknown, message: string) =>
  logFailure(`${call.action} failed`, cause, message).pipe(
    Effect.annotateLogs({ plugin: entry.action.plugin, call: call.id }),
    Effect.as(failure("failed", message)),
  );

export const died = (call: Call, entry: Registered, cause: Cause.Cause<unknown>) =>
  logged(call, entry, cause, defectMessage(Cause.squash(cause)));

const interrupted = (call: Call) => failure("interrupted", `${call.action} was interrupted`);

const outcomeOf = (call: Call, entry: Registered, exit: Exit.Exit<unknown, ActionFailed>) =>
  Effect.gen(function* () {
    const encoded = yield* Schema.encodeUnknownEffect(entry.action.output)(yield* exit);
    if (!Schema.is(Schema.Json)(encoded))
      return yield* logged(call, entry, encoded, `${call.action} returned output that is not JSON`);
    return { _tag: "Success", output: encoded } satisfies Outcome;
  }).pipe(
    Effect.catchTags({
      ActionFailed: (error) => Effect.succeed(handlerFailure(error)),
      SchemaError: (error) =>
        logged(call, entry, error, `${call.action} returned output its schema rejects`),
    }),
    Effect.catchCause((cause) =>
      Cause.hasInterruptsOnly(cause) ? Effect.succeed(interrupted(call)) : died(call, entry, cause),
    ),
  );

// A plugin's output schema may open an interruptible region, so no stop of the caller reaches this fiber.
const concluded = <E>(link: Link, write: Write<E>, ending: Effect.Effect<Outcome>) =>
  Effect.uninterruptible(
    Effect.flatMap(
      Effect.forkChild(
        Effect.flatMap(ending, (outcome) =>
          Effect.flatMap(claim(link, "ended"), (ended) =>
            ended
              ? Effect.as(write(outcome), outcome).pipe(Effect.ensuring(link.concluding.end))
              : Effect.succeed(outcome),
          ),
        ),
        { startImmediately: true },
      ),
      Fiber.join,
    ),
  );

export const settle = <E>(link: Link, write: Write<E>, outcome: Outcome) =>
  concluded(link, write, Effect.succeed(outcome));

const running = (entry: Callable, request: Request, input: unknown) =>
  entry.delegates
    ? entry.handler
        .run(input, request.call)
        .pipe(withOwnServices(Context.add(entry.services, Delegate, entry.delegate(request))))
    : entry.handler.run(input, request.call).pipe(withOwnServices(entry.services));

export const invoke = <E>(
  entry: Registered,
  handlers: ReadonlyArray<Registration>,
  request: Request,
  write: Write<E>,
): Effect.Effect<Outcome, E> => {
  const { call, link, input, options } = request;
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* (): Effect.fn.Return<Ending> {
      if (entry.stream)
        return failure(
          "invalid",
          `${call.action} cannot be called: it is a stream query, which a client subscribes to`,
        );
      const { action, handler } = entry;
      if (action.session && call.session === undefined)
        return failure("invalid", `${call.action} needs a session`);
      const decision = yield* restore(decide(handlers, call, action, input));
      if (decision._tag === "Block") return failure("denied", decision.message);
      const decoded = yield* restore(
        Effect.result(
          Schema.decodeEffect(action.input)(decision.input, { onExcessProperty: "error" }),
        ),
      );
      if (Result.isFailure(decoded))
        return failure("invalid", `${call.action} rejects its input: ${decoded.failure.message}`);
      const timeout =
        options?.timeout ?? action.timeout ?? handler.timeout?.(decoded.success) ?? actionTimeout;
      const exit = yield* running(entry, request, decoded.success).pipe(
        timeLimited(link, timeout, restore),
      );
      if (Option.isNone(exit))
        return failure(
          "timeout",
          `${call.action} ran longer than ${Duration.format(timeout)}; it may or may not have taken effect`,
        );
      return { _tag: "Ended", exit: exit.value };
    }).pipe(
      Effect.catchCause((cause) =>
        // Becoming interruptible re-raises an interrupt from outside; a hook's own interrupt leaves none.
        Cause.hasInterruptsOnly(cause)
          ? Effect.as(restore(Effect.void), interrupted(call))
          : died(call, entry, cause),
      ),
      Effect.flatMap((ending) =>
        concluded(
          link,
          write,
          ending._tag === "Ended" ? outcomeOf(call, entry, ending.exit) : Effect.succeed(ending),
        ),
      ),
      Effect.provideService(CallChain, link),
    ),
  );
};
