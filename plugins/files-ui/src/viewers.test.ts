// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import {
  click,
  press,
  nth,
  checked,
  disk,
  found,
  labels,
  settled,
  show,
  viewers,
} from "../test/page.ts";

const csv = "/w/x.csv";

const withCsv = (...others: NonNullable<Parameters<typeof show>[2]>) =>
  Effect.gen(function* () {
    const world = yield* disk;
    yield* world.file(csv, "a,b");
    yield* world.state(csv, found(csv, 3));
    const shown = yield* show({ path: csv }, world, others);
    yield* settled(() => shown.element.querySelector("pre, p") !== null);
    return { world, ...shown };
  });

const isCsv = ({ kind, path }: { readonly kind: string; readonly path: string }) =>
  kind === "file" && path.endsWith(".csv");

describe("the viewers of a FilePage", () => {
  it.effect(
    "show a viewer a plugin offers at the default order first, with the built-in one second in the switcher, and the built-in one on a click",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withCsv(viewers("acme/csv-ui", [{ key: "columns" }], isCsv));
        yield* settled(() => labels(element).length === 2);
        expect(labels(element)).toStrictEqual(["acme/csv-ui", "pico/files-ui"]);
        expect(checked(element)).toBe("acme/csv-ui");
        expect(element.querySelector("p")?.textContent).toBe("columns: a,b");
        click(element.querySelector('[role="radio"][aria-checked="false"]'));
        yield* settled(() => element.querySelector("pre") !== null);
        expect(checked(element)).toBe("pico/files-ui");
      }),
  );

  it.effect(
    "show no switcher while one viewer is offered, and the viewer with the smaller order whichever way their plugin names sort, then the smaller type name on equal orders",
    () =>
      Effect.gen(function* () {
        const alone = yield* withCsv();
        expect(labels(alone.element)).toStrictEqual([]);
        const ordered = yield* withCsv(
          viewers("acme/b-ui", [{ key: "one", order: -10 }], isCsv),
          viewers("acme/a-ui", [{ key: "one", order: 0 }], isCsv),
        );
        yield* settled(() => labels(ordered.element).length === 3);
        expect(labels(ordered.element)).toStrictEqual(["acme/b-ui", "acme/a-ui", "pico/files-ui"]);
        const tied = yield* withCsv(
          viewers("acme/z-ui", [{ key: "one" }], isCsv),
          viewers("acme/m-ui", [{ key: "one" }], isCsv),
        );
        yield* settled(() => labels(tied.element).length === 3);
        expect(labels(tied.element)).toStrictEqual(["acme/m-ui", "acme/z-ui", "pico/files-ui"]);
      }),
  );

  it.effect(
    "add the last name segment to the label when one plugin offers two, and keep the choice only for the path it was made on",
    () =>
      Effect.gen(function* () {
        const { element, change, world } = yield* withCsv(
          viewers("acme/csv-ui", [{ key: "columns" }, { key: "rows" }], isCsv),
        );
        yield* settled(() => labels(element).length === 3);
        expect(labels(element)).toStrictEqual([
          "acme/csv-ui · columns",
          "acme/csv-ui · rows",
          "pico/files-ui",
        ]);
        click(element.querySelectorAll('[role="radio"]')[1]);
        yield* settled(() => checked(element) === "acme/csv-ui · rows");
        yield* world.file("/w/y.csv", "c,d");
        yield* world.state("/w/y.csv", found("/w/y.csv", 3));
        change({ path: "/w/y.csv" });
        yield* settled(() => checked(element) === "acme/csv-ui · columns");
      }),
  );

  it.effect("move the choice with the arrow keys and give the focus to the chosen one", () =>
    Effect.gen(function* () {
      const { element } = yield* withCsv(viewers("acme/csv-ui", [{ key: "columns" }], isCsv));
      yield* settled(() => labels(element).length === 2);
      press(element.querySelector('[role="radio"]'), "ArrowRight");
      yield* settled(() => checked(element) === "pico/files-ui");
      expect(element.querySelectorAll('[role="radio"][tabindex="0"]').length).toBe(1);
    }),
  );

  it.effect("skip a handler that offers another plugin's type", () =>
    Effect.gen(function* () {
      const thief = viewers("acme/thief-ui", [{ key: "one" }], isCsv);
      const stolen = {
        ...thief,
        hooks: [nth(viewers("acme/other-ui", [{ key: "one" }], isCsv).hooks, 0)],
      };
      const { element } = yield* withCsv(stolen);
      yield* Effect.yieldNow;
      expect(labels(element)).toStrictEqual([]);
    }),
  );
});
