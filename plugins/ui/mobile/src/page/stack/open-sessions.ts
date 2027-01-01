import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import * as SubscriptionRef from "effect/SubscriptionRef";
import type { OpenRequest } from "@usepico/ui-page/front-end";

// Opens each session the app's bar asks for as a page of its own over the stack, at once. Then it asks whether the session
// exists, and goes back when it does not, unless another page has come on top by then. It starts listening at once, which
// is how the page tells the app that it can.
export const openSessions = (
  sessions: Stream.Stream<string>,
  {
    open,
    exists,
    top,
    back,
  }: {
    readonly open: (request: OpenRequest) => void;
    readonly exists: (session: string) => Effect.Effect<boolean>;
    readonly top: SubscriptionRef.SubscriptionRef<string>;
    readonly back: () => void;
  },
) =>
  Effect.forkScoped(
    Stream.runForEach(sessions, (session) =>
      Effect.gen(function* () {
        open({
          feature: "pico/conversation-ui/conversation",
          props: { session },
          where: "tab",
          caller: null,
        });
        const page = yield* SubscriptionRef.get(top);
        yield* Effect.forkScoped(
          Effect.raceFirst(
            Effect.flatMap(exists(session), (found) =>
              found
                ? Effect.void
                : Effect.flatMap(SubscriptionRef.get(top), (now) =>
                    Effect.sync(() => {
                      if (now === page) back();
                    }),
                  ),
            ),
            Stream.runDrain(Stream.filter(SubscriptionRef.changes(top), (now) => now !== page)),
          ),
        );
      }),
    ),
    { startImmediately: true },
  );
