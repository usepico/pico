import * as Effect from "effect/Effect";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { UsageError } from "./exit-code.ts";

const utf8 = new TextDecoder("utf-8", { fatal: true });

export const stdinText = Effect.gen(function* () {
  const stdio = yield* Stdio.Stdio;
  const bytes = yield* Stream.mkUint8Array(stdio.stdin).pipe(
    Effect.mapError((error) => new UsageError({ message: `cannot read stdin: ${error.message}` })),
  );
  return yield* Effect.try({
    try: () => utf8.decode(bytes),
    catch: () => new UsageError({ message: "stdin is not UTF-8" }),
  });
});
