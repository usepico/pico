import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { OpenFile } from "@usepico/ui/client";
import { OpenAnswer } from "../../launch.ts";

interface Bridge {
  readonly openFile: (path: string) => Promise<unknown>;
}

const isBridge = (exposed: unknown): exposed is Bridge =>
  Predicate.hasProperty(exposed, "openFile") && Predicate.isFunction(exposed.openFile);

// Over what main/preload.ts gives the page, null in a page that was loaded without it.
export const openFileOver = (exposed: unknown): OpenFile | null =>
  isBridge(exposed)
    ? {
        open: (path) =>
          Effect.tryPromise({ try: () => exposed.openFile(path), catch: String }).pipe(
            Effect.flatMap((answer) =>
              Effect.mapError(Schema.decodeUnknownEffect(OpenAnswer)(answer), String),
            ),
            Effect.flatMap((answer) => {
              switch (answer._tag) {
                case "Opened":
                  return Effect.succeed("opened" as const);
                case "ShownInFolder":
                  return Effect.succeed("shown-in-folder" as const);
                case "Failed":
                  return Effect.fail(answer.reason);
              }
            }),
          ),
      }
    : null;
