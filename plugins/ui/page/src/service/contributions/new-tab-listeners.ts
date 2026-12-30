import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { NewTab, type NewTabRequest, NewTabRequests } from "@usepico/ui/client";
import type { Plugin } from "../plugins.ts";
import { idsIn } from "./loaded.ts";

export class NewTabListeners extends Context.Service<
  NewTabListeners,
  { readonly send: (id: string, request: NewTabRequest) => boolean }
>()("pico/ui-page/NewTabListeners") {}

export const makeNewTabListeners = () => {
  const listening = new Map<string, Set<(request: NewTabRequest) => void>>();
  return {
    send: (id: string, request: NewTabRequest) => {
      const listeners = listening.get(id);
      listeners?.forEach((listener) => listener(request));
      return listeners !== undefined && listeners.size > 0;
    },
    listen: (id: string): Stream.Stream<NewTabRequest> =>
      Stream.unwrap(
        Effect.gen(function* () {
          const queue = yield* Queue.unbounded<NewTabRequest>();
          const listener = (request: NewTabRequest) => void Queue.offerUnsafe(queue, request);
          yield* Effect.acquireRelease(
            Effect.sync(() => {
              const listeners = listening.get(id) ?? new Set();
              listeners.add(listener);
              listening.set(id, listeners);
            }),
            () =>
              Effect.sync(() => {
                const listeners = listening.get(id);
                listeners?.delete(listener);
                if (listeners?.size === 0) listening.delete(id);
              }),
          );
          return Stream.fromQueue(queue);
        }),
      ),
  };
};

export const NewTabListenersLive = Layer.unwrap(
  Effect.sync(() => {
    const { send, listen } = makeNewTabListeners();
    return Layer.mergeAll(
      Layer.succeed(NewTabListeners, { send }),
      Layer.succeed(NewTabRequests, listen),
    );
  }),
);

// The value of the NewTab hook over this list of plugins alone, now and after each change of a handler.
export const newTabIn = (plugins: ReadonlyArray<Plugin>) => idsIn(NewTab, plugins);
