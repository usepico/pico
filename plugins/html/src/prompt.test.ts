import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { LoopApi } from "@usepico/loop/api";
import { Theme } from "@usepico/ui/api";
import { S1, tempDir, withReplies } from "../test/html.ts";

it.effect(
  "puts the same text once in every request, with each token of the theme as --name in the theme's order",
  () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const systemOf = Effect.map(
        Actions.call(LoopApi.actions.render, { session: S1 }),
        (rendered) => ("system" in rendered ? rendered.system : []),
      );
      const [first, second] = yield* withReplies(dir, () => Effect.all([systemOf, systemOf]));
      expect(second).toStrictEqual(first);
      const parts = (first ?? []).filter((part) => part.includes("To show the user an HTML page"));
      expect(parts).toHaveLength(1);
      const tokens = Object.keys(Theme.defaults).map((name) => `--${name}`);
      expect(tokens.length).toBeGreaterThan(30);
      expect(
        parts[0]?.endsWith(
          `set on :root: ${tokens.join(", ")}. A canvas refuses a token's light-dark(...) text, so read a color with getComputedStyle(element).color.`,
        ),
      ).toBe(true);
      expect(parts[0]).toContain("![title](/abs/page.html) on its own line of your reply");
    }).pipe(Effect.scoped),
);
