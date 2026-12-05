import * as Effect from "effect/Effect";
import * as Sink from "effect/Sink";
import * as Stdio from "effect/Stdio";
import * as Stream from "effect/Stream";
import { StdoutClosed } from "./exit-code.ts";

export const printLines = <E, R>(lines: Stream.Stream<string, E, R>) =>
  Effect.gen(function* () {
    const stdio = yield* Stdio.Stdio;
    yield* Stream.run(
      Stream.map(lines, (line) => `${line}\n`),
      Sink.mapError(stdio.stdout(), () => new StdoutClosed()),
    );
  });

export const print = (text: string) => printLines(Stream.make(text));
