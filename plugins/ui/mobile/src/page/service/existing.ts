import * as Effect from "effect/Effect";
import * as Result from "effect/Result";
import * as Stream from "effect/Stream";
import type { Client } from "@usepico/server/protocol";

type Link =
  | { readonly _tag: "Connecting" | "Disconnected" }
  | { readonly _tag: "Connected"; readonly client: Client };

// The sessions of a stream that the pico still has. A session that was deleted since the user tapped on it is not opened, so
// the page stays on its list and shows no error page; when the pico cannot be asked, the session is opened all the same.
export const existing = (
  sessions: Stream.Stream<string>,
  connection: { readonly link: Effect.Effect<Link> },
): Stream.Stream<string> =>
  Stream.filterEffect(sessions, (session) =>
    Effect.gen(function* () {
      const link = yield* connection.link;
      if (link._tag !== "Connected") return true;
      const asked = yield* Effect.result(link.client.call("pico/transcript/session", { session }));
      return !(
        Result.isSuccess(asked) &&
        asked.success._tag === "Success" &&
        asked.success.output === null
      );
    }),
  );
