import * as Effect from "effect/Effect";
import { type Definition, definitionIn } from "./definition.ts";
import type { Found } from "./found-plugin.ts";

export const builtinsIn = (builtins: ReadonlyArray<Definition>) =>
  Effect.forEach(builtins, (builtin) =>
    Effect.matchEffect(definitionIn(builtin), {
      onSuccess: (definition) =>
        Effect.succeed<Found>({
          _tag: "Loaded",
          source: { _tag: "Builtin", id: definition.api.id },
          definition,
        }),
      onFailure: ({ id, message }) =>
        id === undefined
          ? Effect.die(new Error(`a builtin has no plugin id the host can read: ${message}`))
          : Effect.succeed<Found>({ _tag: "Broken", source: { _tag: "Builtin", id }, id, message }),
    }),
  );
