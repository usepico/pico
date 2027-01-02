import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Client } from "@usepico/server/protocol";

type Link =
  | { readonly _tag: "Connecting" | "Disconnected" }
  | { readonly _tag: "Connected"; readonly client: Client };

const WAIT = Duration.seconds(10);

// Whether pico has a session, asked of the first connection that answers, however long it takes to have one. It never
// returns while pico cannot be asked, so the caller ends the wait when it no longer needs the answer.
export const exists =
  (connection: { readonly links: Stream.Stream<Link> }) =>
  (session: string): Effect.Effect<boolean> =>
    connection.links.pipe(
      Stream.switchMap((link) =>
        link._tag !== "Connected"
          ? Stream.empty
          : Stream.fromEffect(
              link.client.call("pico/transcript/session", { session }, { timeout: WAIT }).pipe(
                Effect.map((asked) =>
                  asked._tag === "Success" ? Option.some(asked.output !== null) : Option.none(),
                ),
                Effect.orElseSucceed(() => Option.none<boolean>()),
              ),
            ),
      ),
      Stream.filter(Option.isSome),
      Stream.runHead,
      Effect.flatMap(
        Option.match({
          onNone: () => Effect.never,
          onSome: (answer) => Effect.succeed(answer.value),
        }),
      ),
    );
