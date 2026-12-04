import * as Effect from "effect/Effect";

export const logFailure = (title: string, cause: unknown, message: string) =>
  Effect.logError(title, cause).pipe(
    // Effect's loggers throw on a cause they cannot print, such as an Error whose message getter throws.
    Effect.catchDefect(() => Effect.logError(title, message)),
  );
