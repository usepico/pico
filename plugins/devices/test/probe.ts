import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, KernelApi, Plugin } from "@usepico/kernel-api";
import { ServerApi } from "@usepico/server/api";

export const ProbeApi = Plugin.api("test/probe", {
  actions: {
    echo: Action.define({
      description: "Answers the text it gets.",
      input: Schema.Struct({ text: Schema.String }),
      output: Schema.String,
    }),
    noise: Action.define({
      description:
        "Answers random text of this many bytes, which does not compress below 3/4 of them.",
      input: Schema.Struct({ bytes: Schema.Int }),
      output: Schema.String,
    }),
    zeros: Action.define({
      description: "Answers this many zeros.",
      input: Schema.Struct({ length: Schema.Int }),
      output: Schema.String,
    }),
    feed: Action.define({
      description: "Streams each text the test publishes.",
      stream: true,
      output: Schema.String,
    }),
  },
});

const noiseOf = (bytes: number) => {
  const random = new Uint8Array(Math.ceil((bytes * 3) / 4));
  for (let at = 0; at < random.length; at += 65_536)
    crypto.getRandomValues(random.subarray(at, at + 65_536));
  return Buffer.from(random).toString("base64").slice(0, bytes);
};

// Actions for phones to call, and a gate that holds each ticket pico/devices asks for while it is shut.
export const makeProbe = Effect.gen(function* () {
  const published = yield* PubSub.unbounded<string>();
  const texts: Array<string> = [];
  const echoed: Array<string> = [];
  let feeding = 0;
  let mostFeeding = 0;
  let gate:
    | { readonly reached: Deferred.Deferred<void>; readonly opened: Deferred.Deferred<void> }
    | undefined;
  const definition = Plugin.define(ProbeApi, {
    requires: [KernelApi, ServerApi],
    setup: () =>
      Effect.gen(function* () {
        yield* Hooks.on(
          KernelApi.hooks["action-call"],
          (value) =>
            gate !== undefined && value.call.action === ServerApi.actions.ticket.name
              ? Deferred.succeed(gate.reached, undefined).pipe(
                  Effect.andThen(Deferred.await(gate.opened)),
                  Effect.as(value),
                )
              : Effect.succeed(value),
          { stage: "extend" },
        );
        return {
          echo: {
            run: ({ text }) =>
              Effect.sync(() => {
                echoed.push(text);
                return text;
              }),
          },
          noise: {
            run: ({ bytes }) =>
              Effect.sync(() => {
                const text = noiseOf(bytes);
                texts.push(text);
                return text;
              }),
          },
          zeros: { run: ({ length }) => Effect.sync(() => "0".repeat(length)) },
          feed: {
            run: () =>
              Effect.acquireRelease(
                Effect.sync(() => {
                  feeding++;
                  mostFeeding = Math.max(mostFeeding, feeding);
                }),
                () => Effect.sync(() => feeding--),
              ).pipe(
                Effect.andThen(PubSub.subscribe(published)),
                Effect.map(Stream.fromSubscription),
              ),
          },
        };
      }),
  });
  return {
    definition,
    // The texts noise answered, and those echo was asked for.
    texts,
    echoed,
    feeding: () => feeding,
    // The most feeds that were open at one time.
    mostFeeding: () => mostFeeding,
    publish: (text: string) => PubSub.publish(published, text),
    shut: Effect.gen(function* () {
      const made = { reached: yield* Deferred.make<void>(), opened: yield* Deferred.make<void>() };
      gate = made;
      return {
        reached: Deferred.await(made.reached),
        open: Deferred.succeed(made.opened, undefined),
      };
    }),
  };
});
