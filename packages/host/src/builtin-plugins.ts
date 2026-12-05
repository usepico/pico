import * as Effect from "effect/Effect";
import { type Definition, definitionIn } from "./definition.ts";
import type { Found } from "./found-plugin.ts";

export const builtinsIn = (builtins: ReadonlyArray<Definition>) =>
  Effect.forEach(builtins, (builtin) => {
    const source = { _tag: "Builtin", id: builtin.api.id } as const;
    return Effect.match(definitionIn(builtin), {
      onSuccess: (definition): Found => ({ _tag: "Loaded", source, definition }),
      onFailure: ({ message }): Found => ({ _tag: "Broken", source, id: source.id, message }),
    });
  });
