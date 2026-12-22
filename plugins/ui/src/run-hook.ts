import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { Stage } from "@usepico/kernel-api";
import type { Placed } from "./loaded.ts";

export interface Ruled<A> {
  readonly name: string;
  readonly value: Schema.Codec<A, unknown>;
  readonly check?: ((ran: Ran<A>) => string | undefined) | undefined;
}

export interface Ran<A> {
  readonly plugin: string;
  readonly input: A;
  readonly output: A;
}

export interface Skipped {
  readonly plugin: string;
  readonly message: string;
}

const rankOf = ({ stage }: Placed) => Stage.order.findIndex((each) => each.stage === stage);

const inOrder = (handlers: ReadonlyArray<Placed>) =>
  handlers.toSorted((a, b) =>
    rankOf(a) !== rankOf(b)
      ? rankOf(a) - rankOf(b)
      : a.plugin === b.plugin
        ? 0
        : a.plugin < b.plugin
          ? -1
          : 1,
  );

// A value a handler changes in place would reach the next handler and the hook's later runs with
// the change though the handler is skipped, so each value a handler gets is frozen.
const frozen = <A>(value: A): A => {
  if (
    typeof value === "object" &&
    value !== null &&
    !Object.isFrozen(value) &&
    (Array.isArray(value) || [Object.prototype, null].includes(Object.getPrototypeOf(value)))
  ) {
    Object.freeze(value);
    for (const each of Object.values(value)) frozen(each);
  }
  return value;
};

// Runs the hook's handlers by stage, then by plugin name, each on the value the one before
// returned. A handler that throws, returns a value the hook's schema rejects, breaks the hook's
// check or changes its value in place is skipped, and the next one gets the value it was given.
export const runHandlers = <A>(
  hook: Ruled<A>,
  handlers: ReadonlyArray<Placed>,
  value: A,
): { readonly value: A; readonly skipped: ReadonlyArray<Skipped> } => {
  const type = Schema.toType(hook.value);
  const decoded = Schema.decodeUnknownResult(type);
  const skipped: Array<Skipped> = [];
  let folded = frozen(value);
  for (const handler of inOrder(handlers.filter((each) => each.hook === hook.name))) {
    const why = whyNot(hook, handler, folded, decoded);
    if (typeof why === "string")
      skipped.push({
        plugin: handler.plugin,
        message: `the ${hook.name} handler of ${handler.plugin} failed; the hook goes on without it: ${why}`,
      });
    else folded = frozen(why.value);
  }
  return { value: folded, skipped };
};

const whyNot = <A>(
  hook: Ruled<A>,
  handler: Placed,
  input: A,
  decoded: (value: unknown) => Result.Result<A, Schema.SchemaError>,
): string | { readonly value: A } => {
  let returned: unknown;
  try {
    returned = handler.run(input);
  } catch (error) {
    return `it threw ${String(error)}`;
  }
  const output = decoded(returned);
  if (Result.isFailure(output))
    return `it returned a value that does not match the hook's value schema: ${output.failure.message}`;
  const broken = hook.check?.({ plugin: handler.plugin, input, output: output.success });
  return broken === undefined ? { value: output.success } : `it ${broken}`;
};
