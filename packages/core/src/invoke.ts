import type * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import type {
  AnyAction,
  Call,
  CallOptions,
  Delegate,
  HandlerServices,
  Outcome,
} from "@pico/plugin-api";
import { decide, type Registration } from "./action-call.ts";
import { CallChain, depthLimit, type Link } from "./call-chain.ts";
import type { ActionHandler } from "./plugin.ts";

export interface Registered {
  readonly action: AnyAction;
  readonly handler: ActionHandler;
  readonly services: Context.Context<HandlerServices | Delegate>;
}

export interface Request {
  readonly call: Call;
  readonly link: Link;
  readonly input: Schema.Json;
  readonly options: CallOptions | undefined;
}

export type Code = Extract<Outcome, { readonly _tag: "Failure" }>["code"];

const actionTimeout = Duration.minutes(10);

const failure = (code: Code, message: string): Outcome => ({ _tag: "Failure", code, message });

const logged = (call: Call, entry: Registered, cause: unknown, message: string) =>
  Effect.logError(`${call.action} failed`, cause).pipe(
    Effect.annotateLogs({ plugin: entry.action.plugin, call: call.id }),
    Effect.as(failure("failed", message)),
  );

const execute = (
  entry: Registered,
  handlers: ReadonlyArray<Registration>,
  { call, link, input, options }: Request,
): Effect.Effect<Outcome> =>
  Effect.gen(function* () {
    const { action, handler } = entry;
    const decision = yield* decide(handlers, call, action, input);
    if (decision._tag === "Block") return failure("denied", decision.message);
    const decoded = yield* Effect.result(
      Schema.decodeEffect(action.input)(decision.input, { onExcessProperty: "error" }),
    );
    if (Result.isFailure(decoded))
      return failure("invalid", `${call.action} rejects its input: ${decoded.failure.message}`);
    const timeout =
      options?.timeout ?? action.timeout ?? handler.timeout?.(decoded.success) ?? actionTimeout;
    const output = yield* handler
      .run(decoded.success, call)
      .pipe(Effect.provideContext(entry.services), Effect.timeoutOption(timeout));
    if (Option.isNone(output))
      return failure(
        "timeout",
        `${call.action} ran longer than ${Duration.format(timeout)}; it may or may not have taken effect`,
      );
    const encoded = yield* Schema.encodeUnknownEffect(action.output)(output.value);
    return { _tag: "Success", output: encoded } satisfies Outcome;
  }).pipe(
    Effect.catchTags({
      ActionFailed: (error) => Effect.succeed(failure("failed", error.message)),
      SchemaError: (error) =>
        logged(call, entry, error, `${call.action} returned output its schema rejects`),
    }),
    Effect.catchDefect((defect) =>
      logged(call, entry, defect, defect instanceof Error ? defect.message : String(defect)),
    ),
    Effect.provideService(CallChain, link),
    Effect.ensuring(Deferred.succeed(link.ended, undefined)),
  );

export const invoke = (
  entry: Registered,
  handlers: ReadonlyArray<Registration>,
  request: Request,
): Effect.Effect<Outcome> => {
  const { call, link } = request;
  if (link.depth > depthLimit)
    return Effect.succeed(
      failure("invalid", `${call.action} would make the call chain longer than ${depthLimit}`),
    );
  if (entry.action.session && call.session === undefined)
    return Effect.succeed(failure("invalid", `${call.action} needs a session`));
  const run = execute(entry, handlers, request);
  const { parent } = link;
  return parent === undefined
    ? run
    : Effect.raceFirst(
        run,
        Effect.as(
          Deferred.await(parent.ended),
          failure("interrupted", `${call.action} ended with its parent call ${parent.id}`),
        ),
      );
};
