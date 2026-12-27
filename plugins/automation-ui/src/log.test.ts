// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { settled, wait } from "../test/automation.ts";
import {
  id,
  line,
  longLog,
  minute,
  now,
  open,
  scrollable,
  scrolledTo,
  state,
} from "../test/execution.ts";

describe("the page of an execution", () => {
  it.effect("draws the newest lines of a long log, and the earlier ones when asked", () =>
    Effect.gen(function* () {
      const { page } = yield* open(state(), longLog(1000));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(300);
      expect(page.text()).toContain("700 earlier lines are not drawn");
      yield* page.click(page.byText("button", "Show earlier lines"));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(800);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps what earlier lines added when the reader was at the end of the log", () =>
    Effect.gen(function* () {
      const { page } = yield* open(state({ status: "running", ended: null }), longLog(1000));
      const log = page.one("ol[aria-label=Log]") as HTMLElement;
      const rows = () => page.all("ol[aria-label=Log] li").length;
      // A browser's layout: each row is 10px high, and the box shows 100px.
      const proto = (globalThis as unknown as { HTMLElement: { prototype: object } }).HTMLElement
        .prototype;
      const index = (row: Element) =>
        Array.prototype.indexOf.call(row.parentElement?.children, row);
      const names = ["offsetTop", "offsetHeight", "scrollHeight", "clientHeight"];
      const originals = names.map((name) => Object.getOwnPropertyDescriptor(proto, name));
      Object.defineProperties(proto, {
        offsetTop: {
          configurable: true,
          get: function (this: Element) {
            return index(this) * 10;
          },
        },
        offsetHeight: { configurable: true, get: () => 10 },
        scrollHeight: {
          configurable: true,
          get: function (this: Element) {
            return this.children.length * 10;
          },
        },
        clientHeight: { configurable: true, get: () => 100 },
      });
      yield* Effect.addFinalizer(() =>
        Effect.sync(() => {
          names.forEach((name, n) => {
            const original = originals[n];
            if (original === undefined) Reflect.deleteProperty(proto, name);
            else Object.defineProperty(proto, name, original);
          });
        }),
      );
      yield* scrolledTo(log, 2900);
      yield* page.click(page.byText("button", "Show earlier lines"));
      expect(rows()).toBe(800);
      yield* wait("1 second");
      yield* scrolledTo(log, log.scrollTop);
      yield* wait("1 second");
      expect(rows()).toBe(800);
      expect(log.dataset["follow"]).toBe("false");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never draws more than 2,000 lines however often earlier lines are asked for, and the same for newer ones",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(6000));
        const rows = () => page.all("ol[aria-label=Log] li").length;
        while (page.byText("button", "Show earlier lines") !== undefined)
          yield* page.click(page.byText("button", "Show earlier lines"));
        expect(rows()).toBe(2000);
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")[0]).toBe("line 1");
        while (page.byText("button", "Show newer lines") !== undefined)
          yield* page.click(page.byText("button", "Show newer lines"));
        expect(rows()).toBe(2000);
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)").at(-1)).toBe("line 6000");
      }).pipe(Effect.scoped),
  );

  it.effect("follows the newest line only while the log is at its end", () =>
    Effect.gen(function* () {
      const { page, pico } = yield* open(state({ status: "running", ended: null }), longLog(3));
      const log = yield* scrollable(page);
      const texts = () => page.texts("ol[aria-label=Log] li span:nth-of-type(1)");
      expect(log.dataset["follow"]).toBe("true");
      yield* scrolledTo(log, 200);
      expect(log.dataset["follow"]).toBe("false");
      yield* pico.lines(id, longLog(4));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(200);
      expect(texts()).toStrictEqual(["line 1", "line 2", "line 3"]);
      yield* scrolledTo(log, 900);
      expect(log.dataset["follow"]).toBe("true");
      expect(texts()).toStrictEqual(["line 1", "line 2", "line 3", "line 4"]);
      yield* pico.lines(id, longLog(5));
      yield* wait("1 second");
      expect(log.scrollTop).toBe(1000);
      expect(texts().at(-1)).toBe("line 5");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the lines a reader scrolled up to where they are while new lines come, and offers the newer ones",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(
          state({ status: "running", ended: null }),
          longLog(1000),
        );
        const log = yield* scrollable(page);
        const texts = () => page.texts("ol[aria-label=Log] li span:nth-of-type(1)");
        const before = texts();
        expect(before[0]).toBe("line 701");
        yield* scrolledTo(log, 100);
        yield* pico.lines(id, longLog(1400));
        yield* wait("1 second");
        expect(texts()).toStrictEqual(before);
        expect(log.dataset["follow"]).toBe("false");
        expect(page.text()).toContain("400 newer lines are not drawn");
        yield* page.click(page.byText("button", "Show newer lines"));
        expect(texts()).toHaveLength(700);
        expect(texts()[0]).toBe("line 701");
        yield* page.click(page.byText("button", "Follow the newest line"));
        expect(texts()).toHaveLength(300);
        expect(texts().at(-1)).toBe("line 1400");
        expect(log.dataset["follow"]).toBe("true");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "marks a line of the log box when the log gets the focus, so that the arrow keys go on from it",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(1000));
        const log = yield* scrollable(page);
        const marked = () =>
          page.all("ol[aria-label=Log] li").filter((row) => row.className.includes("marked"));
        expect(marked()).toHaveLength(0);
        yield* Effect.sync(() =>
          log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("focus")),
        );
        yield* settled();
        expect(marked()).toHaveLength(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "adds 500 newer lines when the reader reaches the end of what is drawn, and follows once the newest is within 500",
    () =>
      Effect.gen(function* () {
        const { page, pico } = yield* open(
          state({ status: "running", ended: null }),
          longLog(1000),
        );
        const log = yield* scrollable(page);
        const rows = () => page.all("ol[aria-label=Log] li").length;
        yield* scrolledTo(log, 100);
        yield* pico.lines(id, longLog(1700));
        yield* wait("1 second");
        expect(rows()).toBe(300);
        yield* scrolledTo(log, 900);
        expect(rows()).toBe(800);
        expect(log.dataset["follow"]).toBe("false");
        yield* scrolledTo(log, 100);
        yield* scrolledTo(log, 900);
        expect(log.dataset["follow"]).toBe("true");
        expect(rows()).toBe(300);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "draws a bounded stretch around the time the pointer is on, however long the log is",
    () =>
      Effect.gen(function* () {
        const lines = longLog(20_000);
        const { page } = yield* open(state(), lines);
        const lane = page.one("[class*=underLanes]");
        if (lane === undefined) return yield* Effect.die("no timeline");
        lane.getBoundingClientRect = () => ({ left: 0, width: 1000 }) as DOMRect;
        const rows = page.one("[class*=rows]");
        const pointer = (type: string, x: number) =>
          Effect.suspend(() => {
            rows?.dispatchEvent(
              new (globalThis as never as { PointerEvent: typeof PointerEvent }).PointerEvent(
                type,
                {
                  bubbles: true,
                  clientX: x,
                },
              ),
            );
            return settled();
          });
        yield* pointer("pointerenter", 0);
        const drawn = new Array<number>();
        for (let x = 1000; x >= 0; x -= 50) {
          yield* pointer("pointermove", x);
          drawn.push(page.all("ol[aria-label=Log] li").length);
        }
        expect(Math.max(...drawn)).toBeLessThanOrEqual(300);
        const first = page.texts("ol[aria-label=Log] li span:nth-of-type(1)")[0];
        expect(Number(first?.replace("line ", ""))).toBeLessThan(1000);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "moves the marked line with the arrow keys, Home and End, and the timeline with it",
    () =>
      Effect.gen(function* () {
        const { page } = yield* open(state(), longLog(1000));
        const log = yield* scrollable(page);
        const marked = () =>
          page
            .all("ol[aria-label=Log] li")
            .filter((row) => row.className.includes("marked"))
            .map((row) => row.querySelector("span")?.textContent);
        const pressed = new Array<boolean>();
        const press = (key: string) =>
          Effect.suspend(() => {
            const event = new (
              globalThis as never as { KeyboardEvent: typeof KeyboardEvent }
            ).KeyboardEvent("keydown", { key, bubbles: true, cancelable: true });
            log.dispatchEvent(event);
            pressed.push(event.defaultPrevented);
            return settled();
          });
        expect(marked()).toStrictEqual([]);
        yield* press("ArrowDown");
        expect(marked()).toStrictEqual(["line 701"]);
        yield* press("ArrowDown");
        expect(marked()).toStrictEqual(["line 702"]);
        yield* press("ArrowUp");
        yield* press("ArrowUp");
        expect(marked()).toStrictEqual(["line 700"]);
        expect(page.one("[class*=chip]")).toBeDefined();
        yield* Effect.sync(() => {
          log.scrollTop = 500;
        });
        yield* press("Home");
        expect(marked()).toStrictEqual(["line 1"]);
        // The first line is brought into view, though it was not in the box when Home was pressed.
        expect(log.scrollTop).toBeLessThanOrEqual(0);
        expect(page.all("ol[aria-label=Log] li").length).toBeLessThanOrEqual(300);
        yield* press("End");
        expect(marked()).toStrictEqual(["line 1000"]);
        expect(log.dataset["follow"]).toBe("true");
        // The log does not scroll by itself as well.
        expect(pressed).toStrictEqual([true, true, true, true, true, true]);
        yield* Effect.sync(() =>
          log.dispatchEvent(new (globalThis as never as { Event: typeof Event }).Event("blur")),
        );
        yield* settled();
        expect(marked()).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "shows no line twice when the connection came back before the page noticed it was gone",
    () =>
      Effect.gen(function* () {
        const lines = (n: number) =>
          Array.from({ length: n }, (_, k) => line(k + 1, now - minute + k, `line ${k + 1}`));
        const { page, pico } = yield* open(state({ status: "running", ended: null }), lines(3));
        yield* pico.restartFor("100 millis");
        yield* wait("3 seconds");
        yield* pico.lines(id, lines(5));
        yield* wait("1 second");
        expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
          "line 1",
          "line 2",
          "line 3",
          "line 4",
          "line 5",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("goes on with the lines after pico restarted, without any of them twice", () =>
    Effect.gen(function* () {
      const lines = (n: number) =>
        Array.from({ length: n }, (_, k) => line(k + 1, now - minute + k, `line ${k + 1}`));
      const { page, pico } = yield* open(state({ status: "running", ended: null }), lines(3));
      expect(page.all("ol[aria-label=Log] li")).toHaveLength(3);
      yield* pico.restart;
      yield* wait("3 seconds");
      expect(pico.state.tails).toStrictEqual([0, 3]);
      yield* pico.lines(id, lines(5));
      yield* wait("1 second");
      expect(page.texts("ol[aria-label=Log] li span:nth-of-type(1)")).toStrictEqual([
        "line 1",
        "line 2",
        "line 3",
        "line 4",
        "line 5",
      ]);
    }).pipe(Effect.scoped),
  );
});
