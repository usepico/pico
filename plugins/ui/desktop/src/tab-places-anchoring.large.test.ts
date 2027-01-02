// @effect-diagnostics nodeBuiltinImport:off globalJsonInEffect:off
import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { writeFile } from "node:fs/promises";
import { BuiltApp } from "../test/electron.ts";
import { resizedTo } from "../test/layout-window.ts";
import { promise, settled } from "../test/layout-window.ts";
import { FirstParty } from "../test/pico.ts";
import {
  body,
  scrolledTo,
  setup,
  tabTitled,
  topOf,
  viewOf,
  wheelBy,
} from "../test/tab-places-window.ts";

const long = (at: number) =>
  `Paragraph ${at} of the harbor notes. ${"The tide comes in over the quay and the boats rise with it. ".repeat(3)}`;
const notes = (from: number, to: number) =>
  Array.from({ length: to - from }, (_, at) => long(from + at + 1)).join("\n\n");

// The first paragraph that is fully in view and where its top is from the top of the body.
const firstInView = (window: Parameters<typeof body>[0]) =>
  promise(() =>
    body(window, "notes.md").evaluate((each) => {
      const room = each.getBoundingClientRect().top;
      const paragraph = [...each.querySelectorAll("p")].find(
        (one) => one.getBoundingClientRect().bottom > room + 4,
      );
      return paragraph === undefined
        ? null
        : {
            text: (paragraph.textContent ?? "").slice(0, 16),
            at: paragraph.getBoundingClientRect().top - room,
          };
    }),
  );

const offsetOf = (window: Parameters<typeof body>[0], text: string) =>
  promise(() =>
    body(window, "notes.md").evaluate((each, start) => {
      const paragraph = [...each.querySelectorAll("p")].find((one) =>
        (one.textContent ?? "").startsWith(start),
      );
      return paragraph === undefined
        ? null
        : paragraph.getBoundingClientRect().top - each.getBoundingClientRect().top;
    }, text),
  );

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "8 minutes",
})("a markdown tab after its reader scrolled", (it) => {
  it.effect(
    "keeps the text in place when content grows above it, as the browser's scroll anchoring holds it",
    () =>
      Effect.gen(function* () {
        const { window, open, project, reload } = yield* setup;
        yield* Effect.promise(() =>
          writeFile(`${project}/notes.md`, `# Harbor notes\n\n${notes(0, 150)}`),
        );
        yield* open(window, "notes", "notes.md");
        yield* wheelBy(window, "notes.md", 1500);
        yield* settled(topOf(window, "notes.md"), (top) => top > 1000, "20 seconds");
        const place = yield* topOf(window, "notes.md");
        yield* Effect.sleep("1500 millis");
        yield* reload(window);
        yield* promise(() => tabTitled(window, "notes.md").click());
        yield* promise(() => viewOf(window, "notes.md").ready());
        yield* scrolledTo(window, "notes.md", place);
        yield* Effect.sleep("1500 millis");
        const seen = yield* firstInView(window);
        if (seen === null) throw new Error("no paragraph in view");
        yield* promise(() =>
          body(window, "notes.md").evaluate(async (each) => {
            const first = each.querySelector("p");
            const block = document.createElement("div");
            block.style.height = "1000px";
            first?.before(block);
            await new Promise((done) => requestAnimationFrame(() => requestAnimationFrame(done)));
          }),
        );
        yield* Effect.sleep("1 second");
        const after = yield* offsetOf(window, seen.text);
        expect(after).not.toBeNull();
        expect(Math.abs((after ?? 0) - seen.at)).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    400_000,
  );

  it.effect(
    "keeps the text in place when its Panel is resized and the paragraphs wrap differently",
    () =>
      Effect.gen(function* () {
        const { window, open, project, reload } = yield* setup;
        yield* Effect.promise(() =>
          writeFile(`${project}/notes.md`, `# Harbor notes\n\n${notes(0, 150)}`),
        );
        yield* open(window, "notes", "notes.md");
        yield* wheelBy(window, "notes.md", 1500);
        yield* settled(topOf(window, "notes.md"), (top) => top > 1000, "20 seconds");
        const place = yield* topOf(window, "notes.md");
        yield* Effect.sleep("1500 millis");
        yield* reload(window);
        yield* promise(() => tabTitled(window, "notes.md").click());
        yield* promise(() => viewOf(window, "notes.md").ready());
        yield* scrolledTo(window, "notes.md", place);
        yield* Effect.sleep("1500 millis");
        const seen = yield* firstInView(window);
        if (seen === null) throw new Error("no paragraph in view");
        const wide = yield* promise(() => window.page.evaluate(() => innerWidth));
        yield* resizedTo(window, Math.round(wide * 0.6), 900);
        yield* Effect.sleep("1500 millis");
        const after = yield* offsetOf(window, seen.text);
        expect(after).not.toBeNull();
        expect(Math.abs((after ?? 0) - seen.at)).toBeLessThanOrEqual(2);
      }).pipe(Effect.scoped),
    400_000,
  );
});
