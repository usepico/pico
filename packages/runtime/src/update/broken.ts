import * as Data from "effect/Data";
import * as Effect from "effect/Effect";
import { removePartial } from "@usepico/release-blob";

// What a call that throws threw, for the code that words the failure.
export class Broken extends Data.TaggedError("Broken")<{ readonly cause: unknown }> {}

export const attempt = <A>(run: () => A) =>
  Effect.try({ try: run, catch: (cause) => new Broken({ cause }) });

export const attemptPromise = <A>(run: () => Promise<A>) =>
  Effect.tryPromise({ try: run, catch: (cause) => new Broken({ cause }) });

// Removes a path that may be missing, including folders that cannot be written.
export const removal = (path: string) => attempt(() => removePartial(path));
