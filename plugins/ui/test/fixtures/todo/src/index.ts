import * as Effect from "effect/Effect";
import * as PubSub from "effect/PubSub";
import * as Ref from "effect/Ref";
import * as Stream from "effect/Stream";
import { Plugin } from "@usepico/kernel-api";
import { TodoApi } from "./api.ts";

export default Plugin.define(TodoApi, {
  setup: () =>
    Effect.gen(function* () {
      const todos = yield* Ref.make<ReadonlyArray<{ id: string; text: string }>>([]);
      const changed = yield* PubSub.unbounded<void>();
      const open = yield* Ref.make(0);
      return {
        add: {
          run: ({ text }) =>
            Effect.gen(function* () {
              const all = yield* Ref.updateAndGet(todos, (list) => [
                ...list,
                { id: String(list.length + 1), text },
              ]);
              yield* PubSub.publish(changed, undefined);
              return all.length;
            }),
        },
        watch: {
          run: () =>
            Effect.gen(function* () {
              yield* Effect.acquireRelease(
                Ref.update(open, (n) => n + 1),
                () => Ref.update(open, (n) => n - 1),
              );
              const changes = yield* PubSub.subscribe(changed);
              return Stream.concat(Stream.make(undefined), Stream.fromSubscription(changes)).pipe(
                Stream.mapEffect(() => Ref.get(todos)),
              );
            }),
        },
        subscriptions: { run: () => Ref.get(open) },
      };
    }),
});
