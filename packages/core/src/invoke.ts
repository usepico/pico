import * as Cause from "effect/Cause";
import * as Context from "effect/Context";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import {
  type ActionSpec,
  type Call,
  type CallOptions,
  Delegate,
  type HandlerServices,
  type Outcome,
} from "@pico/plugin-api";
import { decide, type Registration } from "./action-call.ts";
import { CallChain, claim, type Link, timeLimited } from "./call-chain.ts";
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

export type Code = Extract<Outcome, { readonly _tag: "Failure" }>["code"];

export type Write<E> = (outcome: Outcome) => Effect.Effect<unknown, E>;

const actionTimeout = Duration.minutes(10);

export const failure = (code: Code, message: string): Outcome => ({
  _tag: "Failure",
  code,
  message,
});

const logged = (call: Call, entry: Registered, cause: unknown, message: string) =>
  Effect.logError(`${call.action} failed`, cause).pipe(
    Effect.annotateLogs({ plugin: entry.action.plugin, call: call.id }),
    Effect.as(failure("failed", message)),
  );

export const settle = <E>(link: Link, write: Write<E>, outcome: Outcome) =>
  Effect.uninterruptible(
    Effect.flatMap(claim(link, "ended"), (ended) =>
      ended ? Effect.as(write(outcome), outcome) : Effect.succeed(outcome),
    ),
  );

const running = (entry: Registered, request: Request, input: unknown) =>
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
  const interrupted = failure("interrupted", `${call.action} was interrupted`);
  return Effect.uninterruptibleMask((restore) =>
    Effect.gen(function* () {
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
      if (Exit.isFailure(exit.value) && Cause.hasInterruptsOnly(exit.value.cause))
        return interrupted;
      const encoded = yield* Schema.encodeUnknownEffect(action.output)(yield* exit.value);
      if (!Schema.is(Schema.Json)(encoded))
        return yield* logged(
          call,
          entry,
          encoded,
          `${call.action} returned output that is not JSON`,
        );
      return { _tag: "Success", output: encoded } satisfies Outcome;
    }).pipe(
      Effect.catchTags({
        ActionFailed: (error) => Effect.succeed(failure("failed", error.reason.message)),
        SchemaError: (error) =>
          logged(call, entry, error, `${call.action} returned output its schema rejects`),
      }),
      Effect.catchCause((cause) => {
        // Becoming interruptible re-raises an interrupt from outside; a hook's own interrupt leaves none.
        if (Cause.hasInterruptsOnly(cause)) return Effect.as(restore(Effect.void), interrupted);
        const defect = Cause.squash(cause);
        return logged(
          call,
          entry,
          cause,
          defect instanceof Error ? defect.message : String(defect),
        );
      }),
      Effect.flatMap((outcome) => settle(link, write, outcome)),
      Effect.provideService(CallChain, link),
    ),
  );
};
