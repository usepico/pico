import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Schema from "effect/Schema";
import * as Stream from "effect/Stream";
import { Action, Hooks, Plugin } from "@usepico/kernel-api";
import { UiApi } from "@usepico/ui/api";
import { type Row, ViewOp } from "@usepico/ui-api";

const CounterApi = Plugin.api("acme/counter", {
  actions: {
    view: Action.query({
      description:
        "Streams the view Counter: a Ping button that calls acme/counter/ping, and how many pings it counted.",
      stream: true,
      output: ViewOp,
    }),
    ping: Action.command({
      description: "Counts one ping and answers how many pings it has counted.",
      output: Schema.Int,
    }),
  },
});

const counted = (count: number): Row => ({
  key: "count",
  order: "1",
  node: { t: "Text", c: [`pings: ${count}`] },
});

export default Plugin.define(CounterApi, {
  requires: [UiApi],
  setup: () =>
    Effect.gen(function* () {
      const pings = yield* Ref.make(0);
      const changes = yield* PubSub.unbounded<number>();
      yield* Hooks.on(
        UiApi.hooks.views,
        (views) =>
          Effect.succeed([
            ...views,
            { title: "Counter", call: { action: CounterApi.actions.view.name, input: {} } },
          ]),
        { stage: "extend" },
      );
      const button: Row = {
        key: "ping",
        order: "0",
        node: {
          t: "Pressable",
          p: { onPress: { call: { action: CounterApi.actions.ping.name, input: {} } } },
          c: ["Ping"],
        },
      };
      return {
        view: {
          run: () =>
            Effect.succeed(
              Stream.concat(
                Stream.fromEffect(Ref.get(pings)).pipe(
                  Stream.map((now): ViewOp => ({ _tag: "Snapshot", rows: [button, counted(now)] })),
                ),
                Stream.fromPubSub(changes).pipe(
                  Stream.map((count): ViewOp => ({ _tag: "Put", row: counted(count) })),
                ),
              ),
            ),
        },
        ping: {
          run: () =>
            Ref.updateAndGet(pings, (count) => count + 1).pipe(
              Effect.tap((count) => PubSub.publish(changes, count)),
            ),
        },
      };
    }),
});
