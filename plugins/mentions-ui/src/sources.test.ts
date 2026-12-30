import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Stream from "effect/Stream";
import { warningsInto } from "@usepico/kernel/testing";
import { UiPlugin } from "@usepico/ui/client";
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
          sourceOf("acme/f-words-ui/words", "Words", () => Stream.make([item("kelp")])),
        ]).pipe(Effect.provide(warningsInto(warnings)));
        const answered = yield* rowsFor("@");
        expect(answered?.lists.at(-1)?.map(({ label, group }) => [group, label])).toStrictEqual([
          ["Broken a-throws", "Broken a-throws could not be searched."],
          ["Broken b-dies", "Broken b-dies could not be searched."],
          ["Broken c-malformed", "Broken c-malformed could not be searched."],
          ["Broken d-repeats", "one"],
          ["Words", "kelp"],
        ]);
        expect(warnings.map((line) => line.split(":")[0]).toSorted()).toStrictEqual([
          "acme/a-throws-ui",
          "acme/b-dies-ui",
          "acme/c-malformed-ui",
          "acme/d-repeats-ui",
          "acme/e-ends-ui",
        ]);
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

  it.effect(
    "tells a draft that chose no workspace null, and a session pico has its workspace and that it started",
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
});
