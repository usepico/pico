import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import { Actions } from "@usepico/kernel-api";
import { WorkspacesApi } from "@usepico/workspaces/api";
import { asUi, called, create, list, tempDir } from "../test/workspaces.ts";

const ulid = /^[0-7][0-9A-HJKMNP-TV-Z]{25}$/u;

const invalid = (path: string) => ({
  _tag: "Failure",
  code: "invalid",
  message: expect.stringContaining(path),
});

describe("create and patch", () => {
  it.effect(
    "answer a new ULID per created workspace and store names trimmed and projects with repeats dropped, in first order, and refuse at input decode a name of only spaces and a path not absolute on this platform",
    () =>
      Effect.gen(function* () {
        const dir = yield* tempDir;
        const [native, foreign] =
          process.platform === "win32" ? ["C:\\app", "/app"] : ["/app", "C:\\app"];
        const { first, second, answers, listed } = yield* asUi(dir, () =>
          Effect.gen(function* () {
            const first = yield* called("pico/workspaces/create", {
              name: "  demo  ",
              projects: ["/a", "/b", "/a"],
            });
            const second = yield* create("x", []);
            const answers = yield* Effect.forEach(
              [
                ["patch", { id: second, name: " next ", projects: ["/c", "/d", "/c"] }],
                ["create", { name: "   ", projects: [] }],
                ["create", { name: "x", projects: ["/a", "rel/path"] }],
                ["create", { name: "x", projects: [native, foreign] }],
                ["patch", { id: second, name: "  " }],
                ["patch", { id: second, projects: ["/a", "c"] }],
              ] as const,
              ([action, input]) => called(`pico/workspaces/${action}`, input),
            );
            return { first, second, answers, listed: yield* list() };
          }),
        );
        expect(first).toMatchObject({
          _tag: "Success",
          output: { id: expect.stringMatching(ulid) },
        });
        const id = first._tag === "Success" ? (first.output as { id: string }).id : "";
        expect(second).toMatch(ulid);
        expect(second).not.toBe(id);
        expect(answers).toMatchObject([
          { _tag: "Success", output: { _tag: "Patched" } },
          invalid('["name"]'),
          invalid('["projects"][1]'),
          invalid('["projects"][1]'),
          invalid('["name"]'),
          invalid('["projects"][1]'),
        ]);
        expect(listed).toStrictEqual([
          { id, name: "demo", projects: ["/a", "/b"], archived: false },
          { id: second, name: "next", projects: ["/c", "/d"], archived: false },
        ]);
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
