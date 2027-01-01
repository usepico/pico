import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { OpenRequest } from "@usepico/ui-page/front-end";

// Opens each session the app's bar asks for as a page of its own over the stack. It starts listening at once, which is how the
// page tells the app that it can.
export const openSessions = (
  sessions: Stream.Stream<string>,
  open: (request: OpenRequest) => void,
) =>
  Effect.forkScoped(
    Stream.runForEach(sessions, (session) =>
      Effect.sync(() =>
        open({
          feature: "pico/conversation-ui/conversation",
          props: { session },
          where: "tab",
          caller: null,
        }),
      ),
    ),
    { startImmediately: true },
  );
