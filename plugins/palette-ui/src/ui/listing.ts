import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { type Source, baseNewTab, baseSources, PaletteUi } from "../api.ts";
import { Message } from "./message.ts";
import { missing } from "./search.ts";

export const listing = Stream.unwrap(
  Effect.gen(function* () {
    const resolveSearch = yield* PaletteUi.hooks.sources.runner;
    const resolveNewTab = yield* PaletteUi.hooks["new-tab"].runner;
    const warned = new Set<string>();
    return Stream.zipLatest(
      resolveSearch(Stream.succeed(baseSources)),
      resolveNewTab(Stream.succeed(baseNewTab)),
    ).pipe(
      Stream.mapEffect(([search, newTab]) =>
        Effect.gen(function* () {
          const absent = yield* missing([...search, ...newTab]);
          for (const { type } of absent)
            if (!warned.has(type)) {
              warned.add(type);
              yield* Effect.logWarning(
                `${type} is listed as a search group, but no plugin provides it`,
              );
            }
          const gone = new Set(absent.map(({ type }) => type));
          const present = (listed: ReadonlyArray<Source>) =>
            listed.filter(({ type }) => !gone.has(type));
          return Message.Synced({ search: present(search), newTab: present(newTab) });
        }),
      ),
    );
  }),
);
