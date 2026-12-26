import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { folderDialogOver } from "@usepico/ui-desktop/front-end";

it.effect(
  "the folder dialog of the page ends as the main process answers, and there is none without the preload script",
  () =>
    Effect.gen(function* () {
      const answers: Array<unknown> = [
        { _tag: "Chosen", path: "/a/demo" },
        { _tag: "Cancelled" },
        { _tag: "Failed", reason: "no GTK portal" },
      ];
      const dialog = folderDialogOver({
        chooseFolder: () => {
          const answer = answers.shift();
          return answer === undefined
            ? Promise.reject(new Error("the window is closing"))
            : Promise.resolve(answer);
        },
      });
      if (dialog === null) return yield* Effect.die("no dialog");
      expect(yield* dialog.choose).toBe("/a/demo");
      expect(yield* dialog.choose).toBeNull();
      expect(yield* Effect.flip(dialog.choose)).toBe("no GTK portal");
      expect(yield* Effect.flip(dialog.choose)).toContain("the window is closing");
      expect(folderDialogOver(undefined)).toBeNull();
    }),
);
