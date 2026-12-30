// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { foldRows, seedRows } from "@usepico/conversation-ui/rows";
import type { Element as DomElement } from "happy-dom";
import { settled } from "@usepico/composer-ui/testing";
import { s1 } from "@usepico/conversation-ui/testing";
import { clickText, daemonDouble, entry, idle, show } from "../test/conversation.ts";

describe("the conversation", () => {
  describe("a notice", () => {
    it("is made from a notice the outline cut with the sending plugin and the first line only, and from a user's message that looks like one as a user row", () => {
      const firstLine = '"bun test" failed (acme/worker, job J)';
      const cut = entry(
        s1,
        "input",
        { from: "acme/worker", notice: true, firstLine },
        "01KDVDNAZ9GMVY4WD7SY5WW001",
      );
      const typed = entry(
        s1,
        "input",
        { from: "pico/server", text: `${firstLine}\nmore` },
        "01KDVDNAZ9GMVY4WD7SY5WW002",
      );
      expect(foldRows(seedRows([cut, typed])).map(({ type, data }) => [type, data])).toStrictEqual([
        ["pico/conversation-ui/notice", { from: "acme/worker", firstLine }],
        ["pico/conversation-ui/user", { text: `${firstLine}\nmore` }],
      ]);
    });

    const noticeFrom = (from: string, text: string, n: number) =>
      entry(
        s1,
        "input",
        { from, text, notice: true },
        `01KDVDNAZ9GMVY4WD7SY5WN${String(n).padStart(3, "0")}`,
        n,
      );
    const noticeRows = (element: DomElement) => [
      ...element.querySelectorAll('li[data-type="pico/conversation-ui/notice"]'),
    ];
    const toggleOf = (row: DomElement) => row.querySelector("button");
    const bellOf = (row: DomElement) => row.querySelector("svg > use")?.getAttribute("href");
    const toggle = (button: DomElement | null) =>
      (button as unknown as { click: () => void }).click();

    it.effect(
      "shows the first line, opens and closes the rest exactly as sent, and tells a screen reader which",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          const text = "Trailing test\n* a\n\n# <tag>\n\n";
          yield* daemon.commit([noticeFrom("pico/jobs", text, 1)]);
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 1);
          const [row] = noticeRows(element);
          if (row === undefined) throw new Error("no notice row");
          expect(toggleOf(row)?.textContent).toBe("Trailing test");
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("false");
          expect(row.querySelector("pre")).toBeNull();
          expect(bellOf(row)).toBe("#pico-icon-bell");

          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") !== null);
          expect(row.querySelector("pre")?.textContent).toBe("* a\n\n# <tag>\n\n");
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("true");
          expect(row.textContent).toContain("from pico/jobs");

          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") === null);
          expect(toggleOf(row)?.getAttribute("aria-expanded")).toBe("false");
        }).pipe(Effect.scoped),
    );

    it.effect(
      "shows a notice of one line, or of a first line and blank lines only, with no button, and a notice from another plugin like one from pico",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.commit([
            noticeFrom("acme/watch", "build 7 is green", 1),
            noticeFrom("pico/jobs", "job failed\n  \n", 2),
            noticeFrom("pico/jobs", "  \n\n", 3),
          ]);
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 3);
          const rows = noticeRows(element);
          expect(rows.map((row) => row.querySelectorAll("button").length)).toStrictEqual([0, 0, 0]);
          expect(rows.map(bellOf)).toStrictEqual(rows.map(() => "#pico-icon-bell"));
          expect(rows.map((row) => row.textContent)).toStrictEqual([
            "build 7 is green from acme/watch",
            "job failed from pico/jobs",
            "Empty notice from pico/jobs",
          ]);
        }).pipe(Effect.scoped),
    );

    const report = '"Run the slow test suite" failed (pico/shell, job 7)';
    const long = `${report}\nFAILED-LINE-1\nFAILED-LINE-2`;
    const detailOf = (row: DomElement) => row.querySelector("div > div")?.textContent;

    it.effect(
      "fetches the rest of a notice when it opens, says Loading… until then, shows the sender with it, and asks once however often it is opened",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.commit([noticeFrom("pico/jobs", long, 1)]);
          yield* daemon.answering.close;
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 1);
          const [row] = noticeRows(element);
          if (row === undefined) throw new Error("no notice row");
          expect(toggleOf(row)?.textContent).toBe(report);
          expect(row.textContent).not.toContain("FAILED-LINE");
          yield* idle;
          expect(daemon.asked).toStrictEqual([]);

          toggle(toggleOf(row));
          yield* settled(() => row.textContent?.includes("Loading…") === true);
          expect(detailOf(row)).toBe("Loading…from pico/jobs");
          expect(row.querySelector("pre")).toBeNull();

          yield* daemon.answering.open;
          yield* settled(() => row.querySelector("pre") !== null);
          expect(row.querySelector("pre")?.textContent).toBe("FAILED-LINE-1\nFAILED-LINE-2");
          expect(toggleOf(row)?.textContent).toBe(report);
          expect(detailOf(row)).toContain("from pico/jobs");

          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") === null);
          toggle(toggleOf(row));
          yield* settled(() => row.querySelector("pre") !== null);
          yield* idle;
          expect(daemon.asked.map(({ seqs }) => seqs.length)).toStrictEqual([1]);
        }).pipe(Effect.scoped),
    );

    it.effect("asks for nothing for notices of one line, however many are shown", () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([
          noticeFrom("acme/watch", "build 7 is green", 1),
          noticeFrom("pico/jobs", `${report}\n \n`, 2),
        ]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => noticeRows(element).length === 2);
        yield* idle;
        expect(
          noticeRows(element).flatMap((row) => [...row.querySelectorAll("button")]),
        ).toHaveLength(0);
        expect(daemon.asked).toStrictEqual([]);
      }).pipe(Effect.scoped),
    );

    it.effect(
      "keeps a notice that was opened when pico stops, says a notice never opened is not loaded until pico is back, and loads it then",
      () =>
        Effect.gen(function* () {
          const daemon = yield* daemonDouble;
          yield* daemon.commit([
            noticeFrom("pico/jobs", long, 1),
            noticeFrom("acme/watch", long, 2),
          ]);
          const { element } = yield* show(daemon, s1);
          yield* settled(() => noticeRows(element).length === 2);
          const [opened, never] = noticeRows(element);
          if (opened === undefined || never === undefined) throw new Error("no notice rows");
          toggle(toggleOf(opened));
          yield* settled(() => opened.querySelector("pre") !== null);

          yield* daemon.disconnect;
          expect(opened.querySelector("pre")?.textContent).toBe("FAILED-LINE-1\nFAILED-LINE-2");
          toggle(toggleOf(never));
          yield* settled(() => never.textContent?.includes("Available when connected") === true);
          expect(detailOf(never)).toBe("Not loadedAvailable when connected to picofrom acme/watch");
          expect(never.querySelector("pre")).toBeNull();

          yield* daemon.reconnect;
          yield* settled(() => never.querySelector("pre") !== null);
          expect(never.textContent).not.toContain("Available when connected");
        }).pipe(Effect.scoped),
    );

    it.effect("says why a notice could not be loaded, and Retry asks again", () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([noticeFrom("pico/jobs", long, 1)]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => noticeRows(element).length === 1);
        const [row] = noticeRows(element);
        if (row === undefined) throw new Error("no notice row");
        yield* daemon.failLoadNext("the disk is full");
        toggle(toggleOf(row));
        yield* settled(() => row.querySelector('[role="alert"]') !== null);
        expect(row.querySelector('[role="alert"]')?.textContent).toBe(
          "The content could not be loaded: the disk is full",
        );
        expect(row.textContent).toContain("Not loaded");
        clickText(element, "Retry");
        yield* settled(() => row.querySelector("pre") !== null);
        expect(row.querySelector('[role="alert"]')).toBeNull();
      }).pipe(Effect.scoped),
    );

    it.effect("starts at the first line that is not blank", () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.commit([noticeFrom("acme/watch", "\n  tide ok\nnext", 1)]);
        const { element } = yield* show(daemon, s1);
        yield* settled(() => noticeRows(element).length === 1);
        const [row] = noticeRows(element);
        if (row === undefined) throw new Error("no notice row");
        expect(toggleOf(row)?.textContent).toBe("  tide ok");
        toggle(toggleOf(row));
        yield* settled(() => row.querySelector("pre") !== null);
        expect(row.querySelector("pre")?.textContent).toBe("next");
      }).pipe(Effect.scoped),
    );
  });
});
