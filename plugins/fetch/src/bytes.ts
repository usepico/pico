import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";

export const joined = (parts: ReadonlyArray<Uint8Array>) =>
  new Uint8Array(Bun.concatArrayBuffers([...parts]));

export const bytesWithin = <E, R, E2>(
  stream: Stream.Stream<Uint8Array, E, R>,
  megabytes: number,
  over: () => Effect.Effect<never, E2>,
): Effect.Effect<Uint8Array, E | E2, R> =>
  Effect.gen(function* () {
    const chunks: Array<Uint8Array> = [];
    let size = 0;
    yield* Stream.runForEach(stream, (chunk) => {
      size += chunk.length;
      if (size > megabytes * 1024 * 1024) return over();
      chunks.push(chunk);
      return Effect.void;
    });
    return joined(chunks);
  });
