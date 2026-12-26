import * as Effect from "effect/Effect";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import type { FolderDialog } from "@usepico/ui/client";
import { FolderAnswer } from "../../launch.ts";

interface Bridge {
  readonly chooseFolder: () => Promise<unknown>;
}

const isBridge = (exposed: unknown): exposed is Bridge =>
  Predicate.hasProperty(exposed, "chooseFolder") && Predicate.isFunction(exposed.chooseFolder);

// Over what main/preload.ts gives the page, null in a page that was loaded without it.
export const folderDialogOver = (exposed: unknown): FolderDialog | null =>
  isBridge(exposed)
    ? {
        choose: Effect.tryPromise({ try: () => exposed.chooseFolder(), catch: String }).pipe(
          Effect.flatMap((answer) =>
            Effect.mapError(Schema.decodeUnknownEffect(FolderAnswer)(answer), String),
          ),
          Effect.flatMap((answer) => {
            switch (answer._tag) {
              case "Chosen":
                return Effect.succeed(answer.path);
              case "Cancelled":
                return Effect.succeed(null);
              case "Failed":
                return Effect.fail(answer.reason);
            }
          }),
        ),
      }
    : null;
