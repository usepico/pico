// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import { vi } from "vitest";
import * as Effect from "effect/Effect";
import { settled, showChanging } from "@usepico/markdown-ui/testing";

const highlighted = vi.hoisted(() => ({ texts: [] as Array<string> }));

// oxlint-disable-next-line eslint/no-restricted-properties -- the highlighter is an external library, and a cached fence draws the same output as a highlighted one, so only its calls show the cache
vi.mock("@pierre/highlights", async (importActual) => ({
  ...(await importActual<typeof import("@pierre/highlights")>()),
  isSupportedLanguage: () => true,
  StreamTokenizer: class {
    pushCode(text: string) {
      highlighted.texts.push(text);
      return [];
    }
    end() {
      return [];
    }
    dispose() {}
  },
}));

const fence = (mark: string, size: number) => `\`\`\`ts\n${mark}${"x".repeat(size)}\n\`\`\``;

const timesHighlighted = (mark: string) =>
  highlighted.texts.filter((text) => text.startsWith(mark)).length;

const showEach = (...fences: ReadonlyArray<string>) =>
  Effect.gen(function* () {
    const { element, change } = yield* showChanging(fences[0] as string);
    for (const each of fences) {
      change(each);
      const mark = each.slice(6, 7);
      yield* settled(
        () => element.querySelector("pre code")?.textContent?.startsWith(mark) === true,
      );
    }
  });

describe("the highlight cache", () => {
  it.effect(
    "highlights a fence again once the fences shown after it pass 1 million characters",
    () =>
      Effect.gen(function* () {
        yield* showEach(fence("a", 600_000), fence("b", 600_000), fence("a", 600_000));
        expect(timesHighlighted("a")).toBe(2);
      }),
  );

  it.effect("highlights a small fence once however many others come between", () =>
    Effect.gen(function* () {
      yield* showEach(fence("c", 10), fence("d", 10), fence("c", 10));
      expect(timesHighlighted("c")).toBe(1);
    }),
  );
});
