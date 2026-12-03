import * as Effect from "effect/Effect";
import type { Entry } from "@pico/plugin-api";
import type { probe } from "./probe.ts";
import { type Answer, models, scripted } from "./scripted.ts";

type Definition = NonNullable<Parameters<typeof probe>[0]["plugins"]>[number];

export const delegated = (entries: ReadonlyArray<Entry>) =>
  entries.flatMap((entry) =>
    entry.kind === "action-result" && entry.data._tag === "Nested" ? [entry.data] : [],
  );

export const session = (answers: ReadonlyArray<Answer>, plugins: ReadonlyArray<Definition>) =>
  Effect.gen(function* () {
    const provider = yield* scripted();
    yield* provider.answer(...answers);
    return { provider, plugins: [provider.plugin, models(), ...plugins] };
  });
