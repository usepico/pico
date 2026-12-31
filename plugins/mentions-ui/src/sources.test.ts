import { describe, expect, it } from "@effect/vitest";
import * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Stream from "effect/Stream";
import * as TestClock from "effect/testing/TestClock";
import { warningsInto } from "@usepico/kernel/testing";
import { ActionName } from "@usepico/kernel-api";
import { MentionsUi } from "@usepico/mentions-ui/api";
import { noWorkspace, UiPlugin } from "@usepico/ui/client";
import { WorkspaceId } from "@usepico/workspaces/api";
import type { Where } from "@usepico/mentions-ui/api";
import { openMentions, session, sourceOf } from "../test/mentions.ts";

const item = (label: string, id = label) => ({ type: "acme/words/word", id, label });
const labels = (rows: ReadonlyArray<{ readonly label: string }> | undefined) =>
  rows?.map((row) => row.label);

describe("the groups of the list", () => {
  it.effect(
    "shows a line in the place of a source that fails, asks it again every second until it answers, and leaves the other groups working",
    () =>
      Effect.gen(function* () {
        let asked = 0;
        const locked = sourceOf("acme/a-notes-ui/notes", "Notes", () =>
          ++asked < 3
            ? Stream.fail(new UiPlugin.CommandFailed({ message: "The notes are locked." }))
            : Stream.make([item("memo")]),
        );
        const words = sourceOf("acme/b-words-ui/words", "Words", () => Stream.make([item("kelp")]));
        const { rowsFor } = yield* openMentions([locked, words]);
        const answered = yield* rowsFor("@", "2500 millis");
        const last = answered?.lists.at(-1);
        expect(labels(last)).toStrictEqual(["memo", "kelp"]);
        const first = answered?.lists.find((rows) => rows.some((row) => row.text === undefined));
        expect(first?.map(({ label, group, text }) => [label, group, text])).toStrictEqual([
          ["The notes are locked.", "Notes", undefined],
          ["kelp", "Words", expect.any(String)],
        ]);
        expect(asked).toBe(3);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says a source could not be searched when it throws, dies or sends an item of another shape, shows an id sent twice once, and warns with the plugin's name",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const broken = (name: string, search: Parameters<typeof sourceOf>[2]) =>
          sourceOf(`acme/${name}-ui/${name}`, `Broken ${name}`, search);
        const { rowsFor } = yield* openMentions([
          broken("a-throws", () => {
            throw new Error("boom");
          }),
          broken("b-dies", () => Stream.die("oops")),
          broken("c-malformed", () => Stream.make([{ type: "t/x", id: "m", label: 3 as never }])),
          broken("d-repeats", () => Stream.make([item("one"), item("one")])),
          broken("e-ends", () => Stream.empty),
          broken("f-type", () => Stream.make([{ type: "not-a-type", id: "m", label: "Memo" }])),
          sourceOf("acme/g-words-ui/words", "Words", () => Stream.make([item("kelp")])),
        ]).pipe(Effect.provide(warningsInto(warnings)));
        const answered = yield* rowsFor("@");
        expect(answered?.lists.at(-1)?.map(({ label, group }) => [group, label])).toStrictEqual([
          ["Broken a-throws", "Broken a-throws could not be searched."],
          ["Broken b-dies", "Broken b-dies could not be searched."],
          ["Broken c-malformed", "Broken c-malformed could not be searched."],
          ["Broken d-repeats", "one"],
          ["Broken f-type", "Broken f-type could not be searched."],
          ["Words", "kelp"],
        ]);
        expect(warnings.map((line) => line.split(":")[0]).toSorted()).toStrictEqual([
          "acme/a-throws-ui",
          "acme/b-dies-ui",
          "acme/c-malformed-ui",
          "acme/d-repeats-ui",
          "acme/e-ends-ui",
          "acme/f-type-ui",
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "sends its first list when every group answered or 100 ms after the first group with a row, so groups that answer close together come as one list",
    () =>
      Effect.gen(function* () {
        const after = (millis: number, label: string) => () =>
          Stream.fromEffect(Effect.as(Effect.sleep(`${millis} millis`), [item(label)]));
        const close = yield* openMentions([
          sourceOf("acme/a-first-ui/first", "First", after(0, "skill")),
          sourceOf("acme/b-second-ui/second", "Second", after(60, "file")),
        ]);
        const together = yield* close.rowsFor("@", "500 millis");
        expect(together?.lists.map(labels)).toStrictEqual([["skill", "file"]]);
        const far = yield* openMentions([
          sourceOf("acme/a-first-ui/first", "First", after(0, "skill")),
          sourceOf("acme/b-second-ui/second", "Second", after(300, "file")),
        ]);
        const apart = yield* far.rowsFor("@", "500 millis");
        expect(apart?.lists.map(labels)).toStrictEqual([["skill"], ["skill", "file"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "lists the rows of the groups that answered at once, and a source that is late joins when it answers, after more than 3 seconds, warned about once",
    () =>
      Effect.gen(function* () {
        const warnings: Array<string> = [];
        const slow = sourceOf("acme/a-slow-ui/slow", "Slow", () =>
          Stream.fromEffect(Effect.as(Effect.sleep("12 seconds"), [item("late")])),
        );
        const words = sourceOf("acme/b-words-ui/words", "Words", () => Stream.make([item("kelp")]));
        const { rowsFor } = yield* openMentions([slow, words]).pipe(
          Effect.provide(warningsInto(warnings)),
        );
        const answered = yield* rowsFor("@", "13 seconds");
        expect(answered?.lists.map(labels)).toStrictEqual([["kelp"], ["late", "kelp"]]);
        expect(warnings).toHaveLength(1);
        expect(warnings[0]).toMatch(
          /^acme\/a-slow-ui: acme\/a-slow-ui\/slow has not answered after 10 seconds/u,
        );
      }).pipe(Effect.scoped),
  );

  it.effect(
    "answers nothing while no group has a row to choose and a source is still answering",
    () =>
      Effect.gen(function* () {
        const none = sourceOf("acme/a-none-ui/none", "None", () => Stream.make([]));
        const hung = sourceOf("acme/b-hung-ui/hung", "Hung", () => Stream.never);
        const { rowsFor } = yield* openMentions([none, hung]);
        const answered = yield* rowsFor("@", "5 seconds");
        expect(answered?.lists).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );
});

describe("the sources hook", () => {
  it.effect(
    "skips a handler that lists a group of another plugin's type or a type twice, with a warning that names its plugin",
    () =>
      Effect.gen(function* () {
        for (const [name, types] of [
          ["acme/evil-ui", ["acme/a-words-ui/other"]],
          ["acme/twice-ui", ["acme/twice-ui/x", "acme/twice-ui/x"]],
        ] as const) {
          const warnings: Array<string> = [];
          const words = sourceOf("acme/a-words-ui/words", "Words", () =>
            Stream.make([item("kelp")]),
          );
          const lister = UiPlugin.define(UiPlugin.api(name, {}), {
            hooks: [
              MentionsUi.hooks.sources.on("extend", (all) => [
                ...all,
                ...types.map((type) => ({ type: ActionName.make(type), title: "Mine" })),
              ]),
            ],
          });
          const { rowsFor } = yield* openMentions([words, lister]).pipe(
            Effect.provide(warningsInto(warnings)),
          );
          const answered = yield* rowsFor("@");
          expect(
            answered?.lists.at(-1)?.map((row) => row.group),
            name,
          ).toStrictEqual(["Words"]);
          expect(
            warnings.filter((line) => line.includes(name)),
            name,
          ).toHaveLength(1);
        }
      }).pipe(Effect.scoped),
  );
});

describe("what a source is told", () => {
  const workspaceId = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");
  const workspace = {
    id: workspaceId,
    name: "harbor",
    projects: ["/work/harbor"],
    archived: false,
  };

  const told = (
    setup: (open: Effect.Success<ReturnType<typeof openMentions>>) => Effect.Effect<void>,
    call: Parameters<typeof openMentions>[1],
  ) =>
    Effect.gen(function* () {
      const seen: Array<Where> = [];
      const source = sourceOf("acme/a-words-ui/words", "Words", (_query, where) => {
        seen.push(where);
        return Stream.make([item("kelp")]);
      });
      const opened = yield* openMentions([source], call);
      yield* setup(opened);
      const answered = yield* opened.rowsFor("@k");
      return { seen, answered };
    }).pipe(Effect.scoped);

  it.effect(
    "tells a draft that chose a workspace the workspace, and that pico has no session yet",
    () =>
      Effect.gen(function* () {
        const { seen } = yield* told(
          ({ drafts }) => Effect.asVoid(drafts.begin(session, workspaceId)),
          (action) =>
            action.name === "pico/workspaces/list"
              ? Effect.succeed([workspace])
              : Effect.fail("unexpected"),
        );
        expect(seen).toStrictEqual([{ session, started: false, workspace }]);
      }),
  );

  it.effect("tells a draft that chose No workspace null, and asks pico for nothing", () =>
    Effect.gen(function* () {
      const { seen } = yield* told(
        ({ drafts }) => Effect.asVoid(drafts.begin(session, noWorkspace)),
        () => Effect.fail("unexpected"),
      );
      expect(seen).toStrictEqual([{ session, started: false, workspace: null }]);
    }),
  );

  it.effect(
    "tells a draft that has not chosen a workspace null, and a session pico has its workspace and that it started",
    () =>
      Effect.gen(function* () {
        const none = yield* told(
          ({ drafts }) => Effect.asVoid(drafts.begin(session, null)),
          () => Effect.fail("unexpected"),
        );
        expect(none.seen).toStrictEqual([{ session, started: false, workspace: null }]);
        const started = yield* told(
          () => Effect.void,
          (action) =>
            action.name === "pico/workspaces/of"
              ? Effect.succeed(workspace)
              : Effect.fail("unexpected"),
        );
        expect(started.seen).toStrictEqual([{ session, started: true, workspace }]);
      }),
  );

  it.effect(
    "says pico is not connected, in the place of the rows, while pico is away, and does not take it for a session pico lacks",
    () =>
      Effect.gen(function* () {
        const { seen, answered } = yield* told(
          () => Effect.void,
          () => Effect.fail({ _tag: "Offline", reason: "gone" }),
        );
        expect(seen).toStrictEqual([]);
        expect(answered?.lists.at(-1)?.map(({ label, text }) => [label, text])).toStrictEqual([
          ["pico is not connected.", undefined],
        ]);
      }),
  );
  it.effect(
    "asks pico for where only once while the list stays open and for 5 seconds at most, and again after the list closed",
    () =>
      Effect.gen(function* () {
        let asked = 0;
        const source = sourceOf("acme/a-words-ui/words", "Words", () =>
          Stream.make([item("kelp")]),
        );
        const { rowsFor } = yield* openMentions([source], (action) => {
          if (action.name !== "pico/workspaces/of") return Effect.fail("unexpected");
          asked++;
          return Effect.succeed(workspace);
        });
        for (const text of ["@", "@k", "@ke"]) yield* rowsFor(text);
        expect(asked).toBe(1);
        yield* rowsFor("@kel", "6 seconds");
        yield* rowsFor("@kelp");
        expect(asked).toBe(2);
        yield* rowsFor("kelp");
        yield* rowsFor("@");
        expect(asked).toBe(3);
      }),
  );
  it.effect(
    "tells the workspace a draft chose last, even when the list was open a moment before",
    () =>
      Effect.gen(function* () {
        const other = {
          ...workspace,
          id: WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W2"),
          name: "dock",
        };
        const seen: Array<string | undefined> = [];
        const source = sourceOf("acme/a-words-ui/words", "Words", (_query, where) => {
          seen.push(where.workspace?.name);
          return Stream.make([item("kelp")]);
        });
        const { rowsFor, drafts } = yield* openMentions([source], (action) =>
          action.name === "pico/workspaces/list"
            ? Effect.succeed([workspace, other])
            : Effect.fail("unexpected"),
        );
        yield* drafts.begin(session, workspaceId);
        yield* rowsFor("@k");
        yield* drafts.update(session, (draft) => ({
          ...draft,
          start: draft.start === null ? null : { ...draft.start, workspace: other.id },
        }));
        yield* rowsFor("@ke");
        expect(seen).toStrictEqual(["harbor", "dock"]);
      }),
  );
  it.effect(
    "with 150 ms for each daemon call, the first rows of an opening come after two round trips, and each later letter after one",
    () =>
      Effect.gen(function* () {
        const words = sourceOf("acme/a-words-ui/words", "Words", (query) =>
          Stream.fromEffect(Effect.as(Effect.sleep("150 millis"), [item(`w${query}`)])),
        );
        const { popup, context } = yield* openMentions([words], (action) =>
          Effect.as(
            Effect.sleep("150 millis"),
            action.name === "pico/workspaces/of" ? workspace : null,
          ),
        );
        const answers: Array<[string, number]> = [];
        let fiber: Fiber.Fiber<void> | undefined;
        const type = (text: string) =>
          Effect.gen(function* () {
            if (fiber !== undefined) yield* Fiber.interrupt(fiber);
            const opened = popup.open({ text, caret: text.length });
            if (opened === null) return;
            fiber = yield* Effect.forkChild(
              Stream.runForEach(popup.rows(opened, session), (rows) =>
                Effect.map(
                  Clock.currentTimeMillis,
                  (at) => void answers.push([rows[0]?.label ?? "", at]),
                ),
              ).pipe(Effect.provideContext(context)),
            );
          });
        const wait = (millis: number) =>
          Effect.repeat(Effect.andThen(Effect.yieldNow, TestClock.adjust("5 millis")), {
            times: millis / 5 - 1,
          });
        // Typed 300 ms apart, each letter is answered before the next.
        yield* type("@");
        yield* wait(310);
        yield* type("@h");
        yield* wait(310);
        yield* type("@ha");
        yield* wait(310);
        // Typed 100 ms apart, the answers of the first letters are interrupted, and only the last one comes.
        yield* type("@har");
        yield* wait(100);
        yield* type("@harb");
        yield* wait(100);
        yield* type("@harbo");
        yield* wait(310);
        // The clock moves in steps of 5 ms. The "@" asks for where and then for rows, so it answers at 300 ms. The next letters find where kept: 150 ms after each letter, and for the letters typed 100 ms apart only the last answers.
        expect(answers).toStrictEqual([
          ["w", 310],
          ["wh", 465],
          ["wha", 775],
          ["wharbo", 1285],
        ]);
      }),
  );

  it.effect("keeps an item that two groups offer in both, each row with an id of its own", () =>
    Effect.gen(function* () {
      const a = sourceOf("acme/a-ui/words", "A", () => Stream.make([item("kelp")]));
      const b = sourceOf("acme/b-ui/words", "B", () => Stream.make([item("kelp")]));
      const { rowsFor } = yield* openMentions([a, b]);
      const rows = (yield* rowsFor("@"))?.lists.at(-1) ?? [];
      expect(rows.map((row) => row.group)).toStrictEqual(["A", "B"]);
      expect(new Set(rows.map((row) => row.id)).size).toBe(2);
    }).pipe(Effect.scoped),
  );
});
