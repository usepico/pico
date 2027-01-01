// The action pico/sessions/attention on a real pico, beside pico/devices and pico/relay, with a value that a test sets. The
// real plugin needs a loop and a transcript; what the phone depends on is the action's name and its stream of values.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import { Action, Plugin } from "@usepico/kernel-api";
import type { Beside } from "@usepico/ui-page/testing";

const Api = Plugin.api("pico/sessions", {
  actions: {
    attention: Action.define({
      description: "Streams the value that a test sets, the current one first.",
      stream: true,
      output: Schema.Json,
    }),
  },
});

export const attentionPico = Effect.gen(function* () {
  const value = yield* SubscriptionRef.make<Schema.Json>({ running: 0, waiting: [] });
  const state = { live: 0, asked: 0, peak: 0 };
  const beside: Beside = {
    name: "@usepico/sessions",
    definition: Plugin.define(Api, {
      setup: () =>
        Effect.succeed({
          attention: {
            run: () =>
              Effect.succeed(
                Stream.unwrap(
                  Effect.sync(() => {
                    state.asked += 1;
                    state.live += 1;
                    state.peak = Math.max(state.peak, state.live);
                    return SubscriptionRef.changes(value).pipe(
                      Stream.ensuring(Effect.sync(() => void (state.live -= 1))),
                    );
                  }),
                ),
              ),
          },
        }),
    }),
  };
  return {
    beside,
    // How many connections ask for the stream now, how many asked in all, and the most there were at once.
    state,
    set: (next: Schema.Json) => SubscriptionRef.set(value, next),
  };
});
