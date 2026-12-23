// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { settled, showChanging } from "@usepico/markdown-ui/testing";
import mermaidUi from "@usepico/mermaid-ui/ui";
import type { Window } from "happy-dom";

// The test environment's happy-dom window, which the root tsconfig's types leave out.
const dom = globalThis as unknown as Window;

const flowchart = (before: string, label: string) =>
  `${before}\n\n\`\`\`mermaid\nflowchart TD\n  A[${label}]\n\`\`\``;

// happy-dom lays nothing out, and pele draws a changed text only into a node with a width.
const laidOut = Effect.acquireRelease(
  Effect.sync(() => {
    const prototype = dom.HTMLElement.prototype;
    const own = Object.getOwnPropertyDescriptor(prototype, "clientWidth");
    Object.defineProperty(prototype, "clientWidth", { configurable: true, get: () => 600 });
    return () =>
      own === undefined
        ? Reflect.deleteProperty(prototype, "clientWidth")
        : Object.defineProperty(prototype, "clientWidth", own);
  }),
  (restore) => Effect.sync(restore),
);

// Each ResizeObserver the window makes that still observes; pele watches the diagram's node with one.
const observing = Effect.acquireRelease(
  Effect.sync(() => {
    const view = dom.document.defaultView ?? dom;
    const own = Object.getOwnPropertyDescriptor(view, "ResizeObserver");
    const live = new Set<object>();
    class Recording {
      observe() {
        live.add(this);
      }
      unobserve() {}
      disconnect() {
        live.delete(this);
      }
    }
    Object.defineProperty(view, "ResizeObserver", { configurable: true, value: Recording });
    return {
      live,
      restore: () =>
        own === undefined
          ? Reflect.deleteProperty(view, "ResizeObserver")
          : Object.defineProperty(view, "ResizeObserver", own),
    };
  }),
  ({ restore }) => Effect.sync(restore),
);

describe("DiagramView", () => {
  it.effect(
    "draws the diagram again when its fence's text changes, shows the code block and why once it does not parse, and draws it once it parses again",
    () =>
      Effect.gen(function* () {
        yield* laidOut;
        const { element, change } = yield* showChanging(flowchart("Before", "First"), [mermaidUi]);
        const diagram = () => element.querySelector('[aria-label="Diagram"]')?.textContent ?? "";
        yield* settled(() => diagram().includes("First"));
        expect(diagram()).toContain("First");
        change(flowchart("After", "Second"));
        yield* settled(() => element.querySelector("p")?.textContent === "After");
        yield* settled(() => diagram().includes("Second"));
        expect(diagram()).toContain("Second");
        expect(diagram()).not.toContain("First");

        change("After\n\n```mermaid\nflowchart TD\n  A[Broken -->\n```");
        yield* settled(() => element.querySelector('[role="alert"]') !== null);
        expect(element.querySelector('[role="alert"]')?.textContent).toMatch(
          /^Diagram not drawn: /u,
        );
        expect(element.querySelector("pre code")?.textContent).toBe("flowchart TD\n  A[Broken -->");
        expect(element.querySelector('[aria-label="Diagram"], [class*="pele"]')).toBeNull();

        change(flowchart("After", "Third"));
        yield* settled(() => diagram().includes("Third"));
        expect(diagram()).toContain("Third");
        expect(element.querySelector('[role="alert"], pre')).toBeNull();
      }),
  );

  it.effect("stops watching the diagram's node once the fence is gone", () =>
    Effect.gen(function* () {
      yield* laidOut;
      const { live } = yield* observing;
      const { element, change } = yield* showChanging(flowchart("Before", "First"), [mermaidUi]);
      yield* settled(() => element.querySelector("svg") !== null);
      expect(live.size).toBeGreaterThan(0);

      change("No diagram");
      yield* settled(() => element.querySelector("svg") === null && live.size === 0);
      expect([element.querySelector("svg"), live.size]).toStrictEqual([null, 0]);
    }),
  );
});
