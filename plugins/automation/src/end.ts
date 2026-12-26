import * as Cause from "effect/Cause";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Schema from "effect/Schema";
import type { PlainSchema } from "./registration.ts";
import type { End } from "./store.ts";

export const encode = (schema: PlainSchema, value: unknown) =>
  Effect.orDie(Schema.encodeEffect(Schema.toCodecJson(schema))(value));

export const endOf = (
  success: PlainSchema,
  failure: PlainSchema,
  exit: Exit.Exit<unknown, unknown>,
): Effect.Effect<End> =>
  Effect.gen(function* () {
    if (Exit.isSuccess(exit))
      return { status: "succeeded", result: yield* encode(success, exit.value), error: null };
    if (Cause.hasInterruptsOnly(exit.cause))
      return { status: "interrupted", result: null, error: null };
    const declared = Cause.findErrorOption(exit.cause);
    const error = Option.isSome(declared)
      ? yield* encode(failure, declared.value)
      : Cause.prettyErrors(exit.cause)
          .map(({ message }) => message)
          .join("; ");
    return { status: "failed", result: null, error };
  });
