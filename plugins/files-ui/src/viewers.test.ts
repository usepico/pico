// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { ActionName } from "@usepico/kernel-api";
import { type FileViewers, FilesUi } from "@usepico/files-ui/api";
import { UiPlugin } from "@usepico/ui/client";
import {
  click,
  press,
  quiet,
  nth,
  checked,
  disk,
  dom,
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
        expect(
          [...element.querySelectorAll('[role="radio"] [class*=scope]')].map(
            (each) => each.textContent,
          ),
        ).toStrictEqual(["acme/", "pico/"]);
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
    "order two viewers of one plugin with equal orders by their type names, whichever way they were offered",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withCsv(
          viewers("acme/csv-ui", [{ key: "rows" }, { key: "columns" }], isCsv),
        );
        yield* settled(() => labels(element).length === 3);
        expect(labels(element)).toStrictEqual([
          "acme/csv-ui · columns",
          "acme/csv-ui · rows",
          "pico/files-ui",
        ]);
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
      expect(dom.document.activeElement?.textContent).toBe("pico/files-ui");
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
      yield* quiet;
      expect(labels(element)).toStrictEqual([]);
      expect(element.textContent).toContain("a,b");
    }),
  );

  it.effect("skip a handler that lists a viewer twice and one that changes the file", () =>
    Effect.gen(function* () {
      const type = ActionName.make("acme/odd-ui/one");
      const odd = (change: (value: FileViewers) => FileViewers) =>
        UiPlugin.define(UiPlugin.api("acme/odd-ui", {}), {
          hooks: [FilesUi.hooks.viewers.on("extend", change)],
        });
      const twice = odd((value) => ({
        ...value,
        viewers: [...value.viewers, { type, order: 0 }, { type, order: 1 }],
      }));
      const moved = odd((value) => ({
        file: { ...value.file, path: "/elsewhere.csv" },
        viewers: [...value.viewers, { type, order: 0 }],
      }));
      const { element } = yield* withCsv(twice, moved);
      yield* quiet;
      expect(labels(element)).toStrictEqual([]);
      expect(element.textContent).toContain("/x.csv".slice(1));
    }),
  );

  it.effect(
    "show the source with the line marked when opened with a line, ahead of a view that cannot mark it, and that view when opened without one",
    () =>
      Effect.gen(function* () {
        const { element, change } = yield* withCsv(
          viewers("acme/csv-ui", [{ key: "columns" }], isCsv),
        );
        yield* settled(() => labels(element).length === 2);
        expect(checked(element)).toBe("acme/csv-ui");
        change({ path: csv, line: { from: 1, to: 1 } });
        yield* settled(() => element.querySelector("[data-lines]") !== null);
        expect(labels(element)).toStrictEqual(["pico/files-ui", "acme/csv-ui"]);
        expect(checked(element)).toBe("pico/files-ui");
        change({ path: csv });
        yield* settled(() => checked(element) === "acme/csv-ui");
      }),
  );

  it.effect(
    "keep the order among the viewers on each side of the line, and show a viewer that marks lines at order 0 ahead of the source",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withCsv(
          viewers("acme/a-ui", [{ key: "one", order: -10 }], isCsv),
          viewers("acme/b-ui", [{ key: "one", order: 0, lines: true }], isCsv),
        );
        yield* settled(() => labels(element).length === 3);
        expect(labels(element)).toStrictEqual(["acme/a-ui", "acme/b-ui", "pico/files-ui"]);
        click(element.querySelectorAll('[role="radio"]')[1]);
        yield* settled(() => checked(element) === "acme/b-ui");
        const world = yield* disk;
        yield* world.file(csv, "a,b");
        yield* world.state(csv, found(csv, 3));
        const aimed = yield* show({ path: csv, line: { from: 1, to: 1 } }, world, [
          viewers("acme/a-ui", [{ key: "one", order: -10 }], isCsv),
          viewers("acme/b-ui", [{ key: "one", order: 0, lines: true }], isCsv),
        ]);
        yield* settled(() => labels(aimed.element).length === 3);
        expect(labels(aimed.element)).toStrictEqual(["acme/b-ui", "pico/files-ui", "acme/a-ui"]);
        expect(checked(aimed.element)).toBe("acme/b-ui");
      }),
  );

  it.effect(
    "show the source for a line after a pick on the path alone, and keep a pick made at a line for that line, also when the file changes",
    () =>
      Effect.gen(function* () {
        const { element, change, world } = yield* withCsv(
          viewers("acme/csv-ui", [{ key: "columns" }], isCsv),
        );
        yield* settled(() => labels(element).length === 2);
        click(element.querySelectorAll('[role="radio"]')[1]);
        yield* settled(() => checked(element) === "pico/files-ui");
        change({ path: csv, line: { from: 1, to: 1 } });
        yield* settled(() => checked(element) === "pico/files-ui");
        click(element.querySelectorAll('[role="radio"]')[1]);
        yield* settled(() => checked(element) === "acme/csv-ui");
        yield* world.file(csv, "a,b\nc,d");
        yield* world.state(csv, found(csv, 7, 2));
        yield* settled(() => element.querySelector("p")?.textContent === "columns: a,b\nc,d");
        expect(checked(element)).toBe("acme/csv-ui");
        change({ path: csv, line: { from: 1, to: 1 } });
        yield* quiet;
        expect(checked(element)).toBe("acme/csv-ui");
        change({ path: csv, line: { from: 2, to: 2 } });
        yield* settled(() => checked(element) === "pico/files-ui");
      }),
  );

  it.effect("show a view without lines for a binary file opened with a line", () =>
    Effect.gen(function* () {
      const world = yield* disk;
      const base = found(csv, 3);
      yield* world.state(csv, {
        ...base,
        file: { ...(base as { file: object }).file, content: "binary" },
      } as never);
      const { element } = yield* show({ path: csv, line: { from: 2, to: 2 } }, world, [
        viewers("acme/csv-ui", [{ key: "columns" }], isCsv),
      ]);
      yield* settled(
        () => element.querySelector("p")?.textContent?.startsWith("columns:") === true,
      );
      expect(labels(element)).toStrictEqual([]);
    }),
  );
});
