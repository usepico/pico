import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { baseSources, PaletteUi } from "../api.ts";
import { Message } from "./message.ts";
import { missing } from "./search.ts";

// The groups the hook lists, now and after each change, leaving out and warning once of each type no plugin
// provides.
export const listing = Stream.unwrap(
  Effect.gen(function* () {
    const resolve = yield* PaletteUi.hooks.sources.runner;
    const warned = new Set<string>();
    return resolve(Stream.succeed(baseSources)).pipe(
      Stream.mapEffect((listed) =>
        Effect.gen(function* () {
          const absent = yield* missing(listed);
          for (const { type } of absent)
            if (!warned.has(type)) {
              warned.add(type);
              yield* Effect.logWarning(
                `${type} is listed as a search group, but no plugin provides it`,
              );
            }
          const gone = new Set(absent.map(({ type }) => type));
          return Message.Synced({ sources: listed.filter(({ type }) => !gone.has(type)) });
        }),
      ),
    );
  }),
);
