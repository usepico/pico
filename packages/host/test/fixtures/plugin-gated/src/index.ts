import * as Effect from "effect/Effect";

// A setup that waits for the promise a test keeps in globalThis.gates[name]. An uninterruptible one
// ignores the kernel's timeout until that promise settles.
export const gatedSetup = (name: string, uninterruptible: boolean) => () => {
  const wait = Effect.promise((): Promise<void> =>
    Reflect.get(Reflect.get(globalThis, "gates"), name),
  );
  return uninterruptible ? Effect.uninterruptible(wait) : wait;
};
