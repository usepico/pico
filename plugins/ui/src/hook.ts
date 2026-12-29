import * as Effect from "effect/Effect";
import type * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import type { Stage } from "@usepico/kernel-api";
import { Loaded } from "./loaded.ts";
import { type Ran, runHandlers } from "./run-hook.ts";

export type { Stage } from "@usepico/kernel-api";
export type { Ran };

export interface Spec<A> {
  readonly description: string;
  readonly value: Schema.Codec<A, unknown>;
  readonly onFailure: "skip";
  // The entries of a record hook that a handler's value may leave out: they are put back before the
  // check and before the next handler.
  readonly defaults?: A;
  // Why a handler's result breaks a rule of the hook that its value schema cannot state, worded to
  // follow "it", or undefined when it keeps the rules.
  readonly check?: (ran: Ran<A>) => string | undefined;
}

export interface Handler {
  readonly hook: string;
  readonly stage: Stage;
  readonly run: (value: unknown) => unknown;
}

export interface Hook<A> extends Spec<A> {
  readonly name: string;
  readonly plugin: string;
  readonly on: (stage: Stage, handler: (value: A) => A) => Handler;
  readonly runner: Effect.Effect<
    <E>(values: Stream.Stream<A, E>) => Stream.Stream<A, E>,
    never,
    Loaded
  >;
}

export const define = <A>(spec: Spec<A>): Spec<A> => spec;

export const bind = <A>(plugin: string, key: string, spec: Spec<A>): Hook<A> => {
  const name = `${plugin}/${key}`;
  const hook: Spec<A> & { readonly name: string } = { ...spec, name };
  return {
    ...hook,
    plugin,
    on: (stage, handler) => ({ hook: name, stage, run: (value) => handler(value as A) }),
    runner: Loaded.useSync(
      (loaded) =>
        <E>(values: Stream.Stream<A, E>) =>
          Stream.suspend(() => {
            const warned = new Set<string>();
            return Stream.zipLatest(values, loaded.changes).pipe(
              Stream.mapEffect(([value, { handlers }]) => {
                const ran = runHandlers(hook, handlers, value);
                const fresh = ran.skipped.filter(({ message }) => !warned.has(message));
                for (const { message } of fresh) warned.add(message);
                return Effect.as(
                  Effect.forEach(fresh, ({ plugin, message }) =>
                    Effect.logWarning(message).pipe(Effect.annotateLogs({ plugin })),
                  ),
                  ran.value,
                );
              }),
            );
          }),
    ),
  };
};

// The first name a handler added to a record hook's value, with the prefix its plugin may use, or
// undefined when it added none outside that prefix.
export const addedOutsideOwnPrefix = ({
  plugin,
  input,
  output,
}: Ran<Record<string, unknown>>):
  | { readonly name: string; readonly prefix: string }
  | undefined => {
  const prefix = `${plugin.replaceAll("/", "-")}-`;
  const name = Object.keys(output).find(
    (each) => !Object.hasOwn(input, each) && !each.startsWith(prefix),
  );
  return name === undefined ? undefined : { name, prefix };
};
