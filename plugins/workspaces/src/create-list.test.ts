import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, called, create, list, tempDir } from "../test/workspaces.ts";

const ulid = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u;

describe("create", () => {
  it.effect(
    "answers a new ULID per workspace and stores the name trimmed and the projects with repeats dropped, in first order",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { first, second, listed } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const first = yield* called("pico/workspaces/create", {
              name: "  demo  ",
              projects: ["/a", "/b", "/a"],
            });
            const second = yield* create("x", []);
            return { first, second, listed: yield* list() };
          }),
        );
        expect(first).toMatchObject({
          _tag: "Success",
          output: { id: expect.stringMatching(ulid) },
        });
        const id = first._tag === "Success" ? (first.output as { id: string }).id : "";
        expect(second).toMatch(ulid);
        expect(second).not.toBe(id);
        expect(listed).toStrictEqual([
          { id, name: "demo", projects: ["/a", "/b"], archived: false },
          { id: second, name: "x", projects: [], archived: false },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "refuses at input decode a name of only spaces and a relative project path, and stores neither",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { blank, relative, empty, listed } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const blank = yield* called("pico/workspaces/create", { name: "   ", projects: [] });
            const relative = yield* called("pico/workspaces/create", {
              name: "x",
              projects: ["/a", "rel/path"],
            });
            const empty = yield* called("pico/workspaces/create", { name: "", projects: [] });
            return { blank, relative, empty, listed: yield* list() };
          }),
        );
        expect(blank).toMatchObject({
          _tag: "Failure",
          code: "invalid",
          message: expect.stringContaining('["name"]'),
        });
        expect(relative).toMatchObject({
          _tag: "Failure",
          code: "invalid",
          message: expect.stringContaining('["projects"][1]'),
        });
        expect(empty).toMatchObject({ _tag: "Failure", code: "invalid" });
        expect(listed).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("refuses at input decode a path that is absolute only on another platform", () =>
    Effect.gen(function* () {
      const dir = yield* tempDir;
      const [native, foreign] =
        process.platform === "win32" ? ["C:\\app", "/app"] : ["/app", "C:\\app"];
      const { refused, listed } = yield* asUi(dir, () =>
        Effect.gen(function* () {
          const refused = yield* called("pico/workspaces/create", {
            name: "x",
            projects: [native, foreign],
          });
          return { refused, listed: yield* list() };
        }),
      );
      expect(refused).toMatchObject({
        _tag: "Failure",
        code: "invalid",
        message: expect.stringContaining('["projects"][1]'),
      });
      expect(listed).toStrictEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("list", () => {
  it.effect(
    "answers the workspaces whose archived equals the input's, which defaults to false, oldest first",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const { ids, unset, unarchived, archived, back } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const ids = [
              yield* create("a", ["/a"]),
              yield* create("b", []),
              yield* create("c", []),
            ];
            const [a, b] = ids;
            if (a === undefined || b === undefined) return yield* Effect.die("no ids");
            yield* Actions.call(WorkspacesApi.actions.patch, { id: b, archived: true });
            yield* Actions.call(WorkspacesApi.actions.patch, { id: a, archived: true });
            const unset = yield* list();
            const unarchived = yield* list(false);
            const archived = yield* list(true);
            yield* Actions.call(WorkspacesApi.actions.patch, { id: b, archived: false });
            return { ids, unset, unarchived, archived, back: yield* list() };
          }),
        );
        const [a, b, c] = ids;
        expect(unset).toStrictEqual([{ id: c, name: "c", projects: [], archived: false }]);
        expect(unarchived).toStrictEqual(unset);
        expect(archived).toStrictEqual([
          { id: a, name: "a", projects: ["/a"], archived: true },
          { id: b, name: "b", projects: [], archived: true },
        ]);
        expect(back).toStrictEqual([
          { id: b, name: "b", projects: [], archived: false },
          { id: c, name: "c", projects: [], archived: false },
        ]);
      }).pipe(Effect.scoped),
  );
});
