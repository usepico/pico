import { describe, expect, it } from "vitest";
import type { Source } from "@usepico/palette-ui/api";
import { groupsOf, State, valueOf } from "@usepico/palette-ui/view";

const sources = ["a", "b", "c"].map((type) => ({ type, title: type }) as unknown as Source);
const ids = ["r0", "r1", "r2", "r3", "r4"];

const random = (seed: number) => () => {
  seed = (seed + 0x6d2b79f5) | 0;
  let t = Math.imul(seed ^ (seed >>> 15), 1 | seed);
  t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t;
  return ((t ^ (t >>> 14)) >>> 0) / 4294967296;
};

const empty: State.Core = {
  answers: {},
  search: 0,
  pin: 0,
  waited: false,
  query: "",
  chosen: null,
  hover: "untouched",
  picked: null,
};

describe("the selection of the palette box", () => {
  const rows = (...ids: ReadonlyArray<string>) => [
    {
      type: "a",
      seq: 1,
      answer: {
        _tag: "Rows" as const,
        rows: ids.map((id) => ({ id, label: id, marks: [] as const })),
      },
    },
  ];

  describe("the hover of the pointer", () => {
    const moving = State.pointerMoved(State.answered(State.opened(empty), 1, rows("r0", "r1")));

    it("rests when an answer changes what is drawn under a moving pointer", () => {
      expect(moving.hover).toBe("moving");
      expect(State.answered(moving, 1, rows("r1", "r0")).hover).toBe("resting");
      expect(State.answered(moving, 1, rows("r0", "r1")).hover).toBe("moving");
    });

    it("stays untouched under an answer when the pointer never moved", () => {
      const untouched = State.answered(State.opened(empty), 1, rows("r0"));
      expect(State.answered(untouched, 1, rows("r1")).hover).toBe("untouched");
    });

    it("moves again on the next pointer event after resting", () => {
      expect(State.pointerMoved(State.answered(moving, 1, rows("r1", "r0"))).hover).toBe("moving");
    });

    it("starts untouched again on a keyboard highlight, a new query and a new opening", () => {
      const resting = State.answered(moving, 1, rows("r1", "r0"));
      expect(State.highlighted(resting, "x", "keyboard").hover).toBe("untouched");
      expect(State.highlighted(resting, null, "keyboard").hover).toBe("untouched");
      expect(State.highlighted(moving, "x", "pointer").hover).toBe("moving");
      expect(State.typed(resting, "q").hover).toBe("untouched");
      expect(State.opened(resting).hover).toBe("untouched");
    });
  });

  it("holds its invariants over 300 random sequences of events", () => {
    for (let seed = 0; seed < 300; seed++) {
      const next = random(seed);
      const pick = <A>(list: ReadonlyArray<A>) => list[Math.floor(next() * list.length)] as A;
      let seq = 0;
      let core = State.opened(empty);
      let selected: string | null = null;
      let blurred = false;
      const items = () => groupsOf(core, sources).items.map(({ value }) => value);
      const settle = () => {
        if (blurred) return;
        const now = items();
        selected = selected !== null && now.includes(selected) ? selected : (now[0] ?? null);
      };
      const answer = (type: string) => ({
        type,
        seq: ++seq,
        answer:
          next() < 0.15
            ? { _tag: "Failed" as const, text: "Locked." }
            : {
                _tag: "Rows" as const,
                rows: ids
                  .filter(() => next() < 0.5)
                  .map((id) => ({ id, label: id, marks: [] as const })),
              },
      });
      settle();
      for (let step = 0; step < 60; step++) {
        const event = pick([
          "typed",
          "answered",
          "answered",
          "answered",
          "keyboard",
          "pointer",
          "leave",
          "blur",
          "focus",
          "pick",
          "pickOld",
          "reopen",
        ]);
        const before = core;
        if (event === "typed") core = State.typed(core, pick(["", "a", "ab"]));
        else if (event === "reopen") core = State.opened(core);
        else if (event === "answered") {
          const batch = Array.from({ length: 1 + Math.floor(next() * 3) }, () =>
            answer(pick(sources).type),
          );
          const search = next() < 0.1 ? core.search - 1 : core.search;
          core = State.answered(core, search, batch);
          if (search === before.search)
            for (const { type, seq: last } of batch.filter(
              (one, at) => batch.findLastIndex((other) => other.type === one.type) === at,
            ))
              expect(core.answers[type]?.seq).toBe(last);
          else expect(core).toBe(before);
        } else if (event === "keyboard" && !blurred && items().length > 0) {
          selected = pick(items());
          core = State.highlighted(core, selected, "keyboard");
        } else if (event === "pointer") {
          if (!blurred && items().length > 0) {
            selected = pick(items());
            core = State.highlighted(core, selected, "pointer");
          }
        } else if (event === "leave" && !blurred) {
          // the list keeps the highlight when the pointer leaves a row, so the box hears nothing
        } else if (event === "blur" && !blurred) {
          blurred = true;
          core = State.highlighted(core, null, "none");
        } else if (event === "focus" && blurred) {
          blurred = false;
          core = State.highlighted(core, selected, "none");
        } else if (event === "pick" && !blurred && items().length > 0) {
          const [, type = "", id = ""] = pick(items()).split("\u0000");
          core = State.picked(core, type, id);
          expect(core.picked?.seq).toBe(core.answers[type]?.seq);
          expect(core.picked?.id).toBe(id);
          core = State.opened(core);
          selected = null;
        } else if (event === "pickOld") {
          const stale = sources.find(
            ({ type }) =>
              core.answers[type] !== undefined && core.answers[type]?.search !== core.search,
          );
          if (stale !== undefined) expect(State.picked(core, stale.type, "r0")).toBe(core);
        }
        settle();
        const now = items();
        if (blurred) continue;
        if (now.length > 0) {
          expect(now).toContain(selected);
          const { chosen, pin } = core;
          const live = chosen !== null && now.includes(valueOf(pin, chosen.type, chosen.id));
          if (live) expect(selected).toBe(valueOf(pin, chosen.type, chosen.id));
          else if (chosen === null) expect(selected).toBe(now[0]);
        }
      }
    }
  });
});
