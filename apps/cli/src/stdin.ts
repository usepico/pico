import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { maxRequestBytes } from "@pico/protocol";
import { UsageError } from "./exit-code.ts";
import { limitText } from "./request-size.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true });

const isSystemError = Schema.is(Schema.Struct({ code: Schema.String, syscall: Schema.String }));

const unreadable = (cause: unknown) =>
  new UsageError({
    message: `cannot read stdin: ${cause instanceof Error ? cause.message : String(cause)}`,
  });

export const stdinText = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  let read = 0;
  const bytes = yield* stdio.stdin.pipe(
    Stream.takeUntil((chunk) => (read += chunk.length) > maxRequestBytes),
    Stream.mkUint8Array,
    Effect.mapError((error) =>
      unreadable(error.reason.cause instanceof Error ? error.reason.cause : error),
    ),
    // Bun's process.stdin throws EISDIR at once on a directory, and effect's NodeStream lets it out as a defect.
    Effect.catchDefect((defect) =>
      isSystemError(defect) ? Effect.fail(unreadable(defect)) : Effect.die(defect),
    ),
  );
  if (bytes.length > maxRequestBytes)
    return yield* new UsageError({
      message: `stdin is too large: it holds more than ${limitText}, the most one request carries`,
    });
  return yield* Effect.try({
    try: () => utf8.decode(bytes),
    catch: () => new UsageError({ message: "stdin is not UTF-8" }),
  });
});
