import { expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { openFileOver } from "@usepico/ui-desktop/front-end";

it.effect(
  "the page's way to open a file ends as the main process answers, and there is none without the preload script",
  () =>
    Effect.gen(function* () {
      const asked: Array<string> = [];
      const answers: Array<unknown> = [
        { _tag: "Opened" },
        { _tag: "ShownInFolder" },
        { _tag: "Failed", reason: "it no longer exists" },
        { _tag: "Unknown" },
      ];
      const opener = openFileOver({
        openFile: (path: string) => {
          asked.push(path);
          const answer = answers.shift();
          return answer === undefined
            ? Promise.reject(new Error("the window is closing"))
            : Promise.resolve(answer);
        },
      });
      if (opener === null) return yield* Effect.die("no opener");
      expect(yield* opener.open("/a/one.pdf")).toBe("opened");
      expect(yield* opener.open("/a/two.sh")).toBe("shown-in-folder");
      expect(yield* Effect.flip(opener.open("/a/three.pdf"))).toBe("it no longer exists");
      expect((yield* Effect.flip(opener.open("/a/four.pdf"))).length).toBeGreaterThan(0);
      expect(yield* Effect.flip(opener.open("/a/five.pdf"))).toContain("the window is closing");
      expect(asked).toStrictEqual([
        "/a/one.pdf",
        "/a/two.sh",
        "/a/three.pdf",
        "/a/four.pdf",
        "/a/five.pdf",
      ]);
      expect(openFileOver(undefined)).toBeNull();
    }),
);
