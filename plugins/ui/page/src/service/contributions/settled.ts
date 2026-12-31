import * as Duration from "effect/Duration";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import type { Link } from "../connection.ts";
import type { Plugin } from "./plugin.ts";

// How long the window, once connected, waits for the plugins to load and give their handlers. The same
// limit a plugin has to load.
const wait = Duration.seconds(10);

// Ends when the latest list has no plugin still loading and each loaded plugin has given its handlers, or,
// if that does not happen, once the window has been connected for the limit. A new list starts the check
// again.
export const handlersSettled = (
  published: Stream.Stream<ReadonlyArray<Plugin>>,
  links: Stream.Stream<Link>,
  given: (plugin: Extract<Plugin, { readonly _tag: "Loaded" }>) => Effect.Effect<void> | undefined,
) =>
  published.pipe(
    Stream.switchMap((list) =>
      list.some((plugin) => plugin._tag === "Broken" && plugin.loading !== false)
        ? Stream.never
        : Stream.fromEffect(
            Effect.forEach(
              list,
              (plugin) => (plugin._tag === "Loaded" ? given(plugin) : undefined) ?? Effect.void,
              { discard: true },
            ),
          ),
    ),
    Stream.runHead,
    Effect.asVoid,
    Effect.raceFirst(
      links.pipe(
        Stream.filter((link) => link._tag === "Connected"),
        Stream.runHead,
        Effect.andThen(Effect.sleep(wait)),
      ),
    ),
  );
