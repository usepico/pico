import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { UsageError } from "./exit-code.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true });

const isSystemError = Schema.is(Schema.Struct({ code: Schema.String, syscall: Schema.String }));

const unreadable = (cause: unknown) =>
  new UsageError({
    message: `cannot read stdin: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

export const stdinText = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const bytes = yield* Stream.mkUint8Array(stdio.stdin).pipe(
    Effect.mapError((error) =>
      unreadable(error.reason.cause instanceof Error ? error.reason.cause : error),
    ),
    // Bun's process.stdin throws EISDIR at once on a directory, and effect's NodeStream lets it out as a defect.
    Effect.catchDefect((defect) =>
      isSystemError(defect) ? Effect.fail(unreadable(defect)) : Effect.die(defect),
    ),
  );
  return yield* Effect.try({
    try: () => utf8.decode(bytes),
    catch: () => new UsageError({ message: "stdin is not UTF-8" }),
  });
});
