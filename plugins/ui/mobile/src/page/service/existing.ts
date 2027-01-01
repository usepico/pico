import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Client } from "@usepico/server/protocol";

type Link =
  | { readonly _tag: "Connecting" | "Disconnected" }
  | { readonly _tag: "Connected"; readonly client: Client };

const WAIT = Duration.seconds(5);

// The sessions of a stream that the pico has, or may have. A session that was deleted since the user tapped on it is not
// opened, so the page stays on its list and shows no error page. A page from a cold web view has no connection yet when the
// session arrives, so the pico is waited for, a few seconds at most; when it is not connected, or cannot be asked, the
// session is opened all the same.
export const existing = (
  sessions: Stream.Stream<string>,
  connection: { readonly links: Stream.Stream<Link> },
): Stream.Stream<string> =>
  Stream.filterEffect(sessions, (session) =>
    Effect.gen(function* () {
      const answered = yield* connection.links.pipe(
        Stream.filter((link) => link._tag !== "Connecting"),
        Stream.runHead,
      );
      if (Option.isNone(answered) || answered.value._tag !== "Connected") return true;
      const asked = yield* answered.value.client.call(
        "pico/transcript/session",
        { session },
        { timeout: WAIT },
      );
      return !(asked._tag === "Success" && asked.output === null);
    }).pipe(
      Effect.timeoutOrElse({ duration: WAIT, orElse: () => Effect.succeed(true) }),
      Effect.orElseSucceed(() => true),
    ),
  );
