// @vitest-environment happy-dom
import { beforeEach, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import filesUi from "@usepico/files-ui/ui";
import workspacesUi from "@usepico/workspaces-ui/ui";
import { demo, phoneWith, settled } from "../../../test/phone.ts";
import { savedStack } from "../../../test/stack.ts";

beforeEach(() => {
  HTMLElement.prototype.showPopover = () => {};
  HTMLElement.prototype.hidePopover = () => {};
  window.matchMedia = () => ({ matches: true }) as never;
  Element.prototype.animate = () => ({ onfinish: null, cancel: () => {} }) as never;
});

const file = (path: string, content: "text" | "binary") => ({
  _tag: "Found",
  file: { kind: "file", path, size: 6, mtime: 1, version: "6:1", content },
});

const on = (path: string, content: "text" | "binary") =>
  phoneWith([demo], {
    uis: [workspacesUi, filesUi],
    streams: {
      "pico/files-ui/watch": Stream.make(file(path, content)).pipe(Stream.concat(Stream.never)),
    },
    answers: {
      "pico/files-ui/read": {
        from: 0,
        data: new TextEncoder().encode("# plan\n"),
        hash: "a".repeat(64),
      },
    },
  });

const opened = (path: string, content: "text" | "binary") =>
  Effect.gen(function* () {
    const { requests, pages } = yield* on(path, content);
    yield* Queue.offer(requests, {
      feature: "pico/files-ui/file-page",
      props: { path },
      where: "tab",
      caller: null,
    });
    return pages;
  });

const buttons = (pages: Element) =>
  [...pages.querySelectorAll("button")].map(
    (each) => each.getAttribute("aria-label") ?? each.textContent,
  );

it.effect(
  "shows the page of a file on the phone as on a shell that can open files, without the Open in default app button, for a file with a view and for one with none",
  () =>
    Effect.gen(function* () {
      const text = yield* opened("/tmp/demo/plan.md", "text");
      yield* settled(() => text.textContent?.includes("# plan") === true);
      expect(text.querySelector("h2")?.textContent).toBe("plan.md");
      expect(buttons(text)).not.toContain("Open in default app");

      const pdf = yield* opened("/tmp/demo/report.pdf", "binary");
      yield* settled(() => pdf.textContent?.includes("No plugin shows this file") === true);
      expect(pdf.textContent).toContain(
        "report.pdf is not text or an image, and no plugin that is on offers a view of it.",
      );
      expect(buttons(pdf)).not.toContain("Open in default app");
    }).pipe(Effect.provide(savedStack()), Effect.scoped),
);
