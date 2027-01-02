// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { writeMention } from "@usepico/mentions/api";
import { holds, reply, session, settled, show, user } from "../test/rail.ts";

const image = { session, hash: "a".repeat(64), mime: "image/png", width: 4, height: 4 };

const thirtyFive = Array.from({ length: 35 }, (_, index) =>
  user(10 + index * 20, `Message ${index + 1} about the harbor`),
);

describe("the rail", () => {
  it.effect(
    "has a tick and a numbered list row for each user message, in order, named by its number and text, with the first row's text the oldest message's",
    () =>
      Effect.gen(function* () {
        const { ticks, list, nav, element } = yield* show(
          thirtyFive.flatMap((row) => [row, reply(Number(row.seqs[0]) + 1)]),
        );
        yield* holds(() => ticks().length === 35);
        expect(nav()?.getAttribute("aria-label")).toBe("Your messages");
        expect(nav()?.getAttribute("data-testid")).toBe("message-rail-ui/rail");
        expect(list()).toHaveLength(35);
        expect(list().map((row) => row.firstElementChild?.textContent)).toStrictEqual(
          Array.from({ length: 35 }, (_, index) => String(index + 1)),
        );
        expect(list()[0]?.children[1]?.textContent).toBe("Message 1 about the harbor");
        expect(ticks()[2]?.getAttribute("aria-label")).toBe(
          "Message 3: Message 3 about the harbor",
        );
        expect(element.querySelector("nav > div:last-child")?.getAttribute("aria-hidden")).toBe(
          "true",
        );
        expect(list().every((row) => row.getAttribute("tabindex") === "-1")).toBe(true);
      }).pipe(Effect.scoped),
  );

  it.effect("shows nothing with fewer than 2 user messages, and the messages' rows only", () =>
    Effect.gen(function* () {
      const none = yield* show([reply(2)]);
      const one = yield* show([user(1, "alone"), reply(2)]);
      yield* settled(() => false);
      expect(none.nav()).toBeNull();
      expect(one.nav()).toBeNull();
      expect(one.element.innerHTML).toBe("<span></span>");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "marks the tick of the last user message at or before the row at the reading position as current, else the first",
    () =>
      Effect.gen(function* () {
        const rows = [
          reply(0),
          user(1, "a"),
          reply(2),
          user(3, "b"),
          reply(4),
          reply(5),
          user(6, "c"),
        ];
        const { ticks, list, reading } = yield* show(rows, 5);
        const current = () => ticks().map((tick) => tick.getAttribute("aria-current"));
        yield* holds(() => ticks().length === 3);
        expect(current()).toStrictEqual(["false", "true", "false"]);
        expect(list().map((row) => row.hasAttribute("data-current"))).toStrictEqual([
          false,
          true,
          false,
        ]);
        for (const [at, expected] of [
          [6, 2],
          [2, 0],
          [6, 2],
          [null, 0],
          [6, 2],
          [99, 0],
          [3, 1],
          [4, 1],
          [0, 0],
        ] as const) {
          yield* reading(at);
          yield* holds(() => current()[expected] === "true");
          expect(current().filter((each) => each === "true")).toHaveLength(1);
        }
      }).pipe(Effect.scoped),
  );

  it.effect(
    "jumps to the message with the row at the top of the view, on a tick and on a list row, and keeps the list closed until the pointer leaves",
    () =>
      Effect.gen(function* () {
        const { ticks, list, nav, opened } = yield* show([user(1, "a"), reply(2), user(3, "b")]);
        yield* holds(() => ticks().length === 2);
        expect(nav()?.hasAttribute("data-dismissed")).toBe(false);
        (ticks()[1] as unknown as HTMLElement).click();
        yield* holds(() => opened.length === 1);
        expect(opened[0]).toStrictEqual({
          feature: "pico/conversation-ui/conversation",
          props: { session },
          where: "reveal",
          at: { seq: 3, align: "start" },
        });
        yield* holds(() => nav()?.hasAttribute("data-dismissed") === true);
        (nav() as unknown as HTMLElement | null)?.dispatchEvent(new Event("pointerleave"));
        yield* holds(() => nav()?.hasAttribute("data-dismissed") === false);
        (list()[0] as unknown as HTMLElement).click();
        yield* holds(() => opened.length === 2);
        expect(opened[1]?.at).toStrictEqual({ seq: 1, align: "start" });
      }).pipe(Effect.scoped),
  );

  it.effect("names a tick by the first 80 characters of a long message", () =>
    Effect.gen(function* () {
      const text = `${"harbor ".repeat(20)}end`;
      const { ticks } = yield* show([user(1, text), user(2, "b")]);
      yield* holds(() => ticks().length === 2);
      expect(ticks()[0]?.getAttribute("aria-label")).toBe(`Message 1: ${text.slice(0, 80)}`);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "shows each message as typed with a mention as @ and its label, and a message of images only as how many",
    () =>
      Effect.gen(function* () {
        const mention = writeMention({ label: "harbor", type: "acme/notes-ui/note", id: "1" });
        const named = [
          "[@%5Bid%5D.tsx](mention:acme/notes-ui/note?id=1)",
          "[@100%25.md](mention:acme/notes-ui/note?id=2)",
        ];
        const { list } = yield* show([
          user(1, `see ${mention}, then **bold** and *.ts`),
          user(2, "", [image]),
          user(3, " \n", [image, image]),
          user(4, "look", [image]),
          user(5, named.join(" and ")),
        ]);
        yield* holds(() => list().length === 5);
        expect(list().map((row) => row.children[1]?.textContent)).toStrictEqual([
          "see @harbor, then **bold** and *.ts",
          "1 image",
          "2 images",
          "look",
          "@[id].tsx and @100%.md",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has one tick for each user row among 1,500 rows and none for another row or a row a handler dropped, and a user row whose data has no text has one that reads No text and counts in the numbering",
    () =>
      Effect.gen(function* () {
        const rows = Array.from({ length: 1_500 }, (_, index) =>
          index % 40 === 0 ? user(index + 1, `m${index}`) : reply(index + 1),
        );
        const { ticks, list } = yield* show(rows);
        yield* holds(() => ticks().length === 38);
        expect(list()[0]?.children[1]?.textContent).toBe("m0");
        expect(list().at(-1)?.children[1]?.textContent).toBe("m1480");
        const dropped = yield* show(rows.filter((row) => row.seqs[0] !== 1));
        yield* holds(() => dropped.ticks().length === 37);
        const odd = { ...user(22, "x"), data: { nothing: true } as never };
        const changed = yield* show(rows.map((row) => (row.seqs[0] === 22 ? odd : row)));
        yield* holds(() => changed.ticks().length === 39);
        expect(
          changed
            .list()
            .slice(0, 3)
            .map((row) => row.textContent),
        ).toStrictEqual(["1m0", "2No text", "3m40"]);
        expect(changed.ticks()[2]?.getAttribute("aria-label")).toBe("Message 3: m40");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "is marked with the side it stands on, so that it opens its list away from that edge",
    () =>
      Effect.gen(function* () {
        const rows = [user(1, "a"), user(2, "b")];
        const right = yield* show(rows);
        const left = yield* show(rows, null, "left");
        yield* holds(() => right.nav() !== null && left.nav() !== null);
        expect(right.nav()?.getAttribute("data-side")).toBe("right");
        expect(left.nav()?.getAttribute("data-side")).toBe("left");
      }).pipe(Effect.scoped),
  );
});
