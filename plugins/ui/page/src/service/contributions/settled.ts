import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import type { Link } from "../connection.ts";
import type { Plugin } from "./plugin.ts";

// How long a plugin's Stream of handlers has, once the window is connected, to give its first list.
const wait = Duration.seconds(2);

// Ends when the first list of plugins has loaded and each plugin of it has given its handlers, or, for one
// that has not, once the window has been connected for a while.
export const handlersSettled = (
  published: Stream.Stream<ReadonlyArray<Plugin>>,
  links: Stream.Stream<Link>,
  given: (plugin: Extract<Plugin, { readonly _tag: "Loaded" }>) => Effect.Effect<void> | undefined,
) =>
  published.pipe(
    Stream.runHead,
    Effect.flatMap((first) =>
      Effect.forEach(
        Option.getOrElse(first, () => []),
        (plugin) => (plugin._tag === "Loaded" ? given(plugin) : undefined) ?? Effect.void,
        { discard: true },
      ).pipe(
        Effect.raceFirst(
          links.pipe(
            Stream.filter((link) => link._tag === "Connected"),
            Stream.runHead,
            Effect.andThen(Effect.sleep(wait)),
          ),
        ),
      ),
    ),
  );
