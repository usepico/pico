import * as Effect from "effect/Effect";
import type * as PlatformError from "effect/PlatformError";
import * as Schema from "effect/Schema";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { StdoutClosed, StdoutFailed } from "./exit-code.ts";

const isBrokenPipe = Schema.is(Schema.Struct({ code: Schema.Literal("EPIPE") }));

const stdoutError = (error: PlatformError.PlatformError) =>
  isBrokenPipe(error.reason.cause)
    ? new StdoutClosed()
    : new StdoutFailed({
        message: error.reason.cause instanceof Error ? error.reason.cause.message : error.message,
      });

export const printLines = <E, R>(lines: Stream.Stream<string, E, R>) =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    yield* Stream.run(
      Stream.map(lines, (line) => `${line}\n`),
      Sink.mapError(stdio.stdout(), stdoutError),
    );
  });

export const print = (text: string) => printLines(Stream.make(text));
