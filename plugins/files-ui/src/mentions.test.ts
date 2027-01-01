import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import { ActionName } from "@usepico/kernel-api";
import { fileMention } from "@usepico/files-tools/api";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { SessionId } from "@usepico/transcript/api";
import { Copies, Daemon, UiPlugin } from "@usepico/ui/client";
import { memoryCopies } from "@usepico/ui/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import filesUi from "@usepico/files-ui/ui";
import { filesSourceType } from "./api.ts";
import { inTurns, marksOf } from "@usepico/files-ui/testing";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const workspace = (...projects: ReadonlyArray<string>) => ({
  id: WorkspaceId.make("01KDVDNA006WS0A7AS7VS1T4T2"),
  name: "Harbor",
  projects,
  archived: false,
});

const serviceOf = <I, S>(context: Context.Context<never>, key: Context.Key<I, S>) =>
  Context.getUnsafe(context as unknown as Context.Context<I>, key);

type Call = (input: {
  readonly folder: string;
  readonly query: string;
}) => Effect.Effect<unknown, unknown>;

const sourceOver = (call: Call) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      (filesUi.features as Layer.Layer<never, never, Daemon | Copies>).pipe(
        Layer.provide(memoryCopies(new Map())),
        Layer.provide(
          Layer.succeed(
            Daemon,
            Daemon.of({
              call: ((action: { readonly name: string }, input: never) =>
                action.name === "pico/files-tools/find"
                  ? call(input)
                  : Effect.die(action.name)) as never,
              subscribe: () => Stream.empty,
            }),
          ),
        ),
      ),
    );
    return serviceOf(context, MentionSource(filesSourceType));
  });

const searched = (query: string, projects: ReadonlyArray<string> | null, call: Call) =>
  Effect.gen(function* () {
    const source = yield* sourceOver(call);
    return yield* Effect.exit(
      Stream.runCollect(
        source.search(query, {
          session,
          started: true,
          workspace: projects === null ? null : workspace(...projects),
        }),
      ),
    );
  }).pipe(Effect.scoped);

const match = (inside: string, ranges: ReadonlyArray<readonly [number, number]> = []) => ({
  path: `/w/harbor/${inside}`,
  inside,
  folder: false,
  ranges: ranges.map(([from, to]) => ({ from, to })),
});
const found = (...matches: ReadonlyArray<ReturnType<typeof match>>) => ({
  matches,
  more: false,
  complete: true,
});

describe("the files source of the list of @", () => {
  it.effect(
    "keeps the order of the action, names each file by its name with its path inside the folder as the detail, and marks the part of the name that matched",
    () =>
      Effect.gen(function* () {
        const asked: Array<unknown> = [];
        const answer = yield* searched("mts", ["/w/harbor"], (input) => {
          asked.push(input);
          return Effect.succeed(
            found(
              match("src/main.test.ts", [
                [4, 5],
                [9, 10],
                [14, 15],
              ]),
              match("a b/[x] #1 \u4f60\u597d.md"),
            ),
          );
        });
        expect(asked).toStrictEqual([{ folder: "/w/harbor", query: "mts" }]);
        expect(Exit.isSuccess(answer) && answer.value.flat()).toStrictEqual([
          {
            type: fileMention,
            id: "/w/harbor/src/main.test.ts",
            label: "main.test.ts",
            detail: "src/main.test.ts",
            marks: [
              [0, 1],
              [5, 6],
              [10, 11],
            ],
          },
          {
            type: fileMention,
            id: "/w/harbor/a b/[x] #1 \u4f60\u597d.md",
            label: "[x] #1 \u4f60\u597d.md",
            detail: "a b/[x] #1 \u4f60\u597d.md",
            marks: [],
          },
        ]);
      }),
  );

  it.effect("names a folder by its name when the action puts a slash after it", () =>
    Effect.gen(function* () {
      const answer = yield* searched("ui", ["/w/harbor"], () =>
        Effect.succeed(found({ ...match("src/ui/"), folder: true, path: "/w/harbor/src/ui" })),
      );
      expect(Exit.isSuccess(answer) && answer.value.flat()).toStrictEqual([
        {
          type: fileMention,
          id: "/w/harbor/src/ui",
          label: "ui",
          detail: "src/ui",
          marks: [],
        },
      ]);
    }),
  );

  it.effect(
    "asks nothing and shows nothing for a draft with no workspace or a workspace with no folder",
    () =>
      Effect.gen(function* () {
        let calls = 0;
        const call: Call = () => Effect.sync(() => ++calls);
        for (const projects of [null, []])
          expect(
            Exit.isSuccess(yield* searched("a", projects, call)) &&
              (yield* searched("a", projects, call)),
          ).toMatchObject({ value: [[]] });
        expect(calls).toBe(0);
      }),
  );

  it.effect(
    "asks each folder of the workspace, takes the first of each, then the second of each, names the folder before the path, and shows a path of two folders once",
    () =>
      Effect.gen(function* () {
        const answer = yield* searched(
          "a",
          ["/w/harbor", "/w/kelp", "/w/harbor/docs"],
          ({ folder }) =>
            Effect.succeed(
              folder === "/w/harbor"
                ? found(match("a1.ts"), match("a2.ts"), {
                    ...match("docs/a5.md"),
                    path: "/w/harbor/docs/a5.md",
                  })
                : folder === "/w/kelp"
                  ? found({ ...match("b1.ts"), path: "/w/kelp/b1.ts" })
                  : found(
                      { ...match("a5.md"), path: "/w/harbor/docs/a5.md" },
                      { ...match("d2.md"), path: "/w/harbor/docs/d2.md" },
                    ),
            ),
        );
        expect(
          Exit.isSuccess(answer) && answer.value.flat().map(({ id, detail }) => [id, detail]),
        ).toStrictEqual([
          ["/w/harbor/a1.ts", "harbor/a1.ts"],
          ["/w/kelp/b1.ts", "kelp/b1.ts"],
          ["/w/harbor/docs/a5.md", "docs/a5.md"],
          ["/w/harbor/a2.ts", "harbor/a2.ts"],
          ["/w/harbor/docs/d2.md", "docs/d2.md"],
        ]);
      }),
  );

  it.effect(
    "costs a folder that fails its own rows, and fails with its message only when every folder failed",
    () =>
      Effect.gen(function* () {
        const partly = yield* searched("a", ["/w/gone", "/w/harbor"], ({ folder }) =>
          folder === "/w/gone"
            ? Effect.fail({ _tag: "Failed", message: "/w/gone does not exist" })
            : Effect.succeed(found(match("a.ts"))),
        );
        expect(Exit.isSuccess(partly) && partly.value.flat().map(({ id }) => id)).toStrictEqual([
          "/w/harbor/a.ts",
        ]);
        const all = yield* searched("a", ["/w/gone", "/w/lost"], ({ folder }) =>
          Effect.fail({ _tag: "Failed", message: `${folder} does not exist` }),
        );
        expect(Exit.isFailure(all) && String(all.cause)).toContain("/w/gone does not exist");
        const away = yield* searched("a", ["/w/harbor"], () =>
          Effect.fail({ _tag: "Offline", reason: "gone" }),
        );
        expect(Exit.isFailure(away) && String(away.cause)).toContain("pico is not connected.");
      }),
  );

  it.effect("interrupts the call of the action when the next query replaces the search", () =>
    Effect.gen(function* () {
      const started = yield* Deferred.make<void>();
      const interrupted = yield* Deferred.make<void>();
      const source = yield* sourceOver(() =>
        Deferred.succeed(started, undefined).pipe(
          Effect.andThen(Effect.never),
          Effect.onInterrupt(() => Deferred.succeed(interrupted, undefined)),
        ),
      );
      const fiber = yield* Effect.forkChild(
        Stream.runDrain(
          source.search("a", { session, started: true, workspace: workspace("/w/harbor") }),
        ),
      );
      yield* Deferred.await(started);
      yield* Fiber.interrupt(fiber);
      yield* Deferred.await(interrupted);
    }).pipe(Effect.scoped),
  );
});

const skills = [
  MentionsUi.hooks.sources.on("init", (all) => [
    ...all,
    { type: ActionName.make("pico/skills-ui/skills"), title: "Skills", order: 1 },
  ]),
];

const groupsWith = (extra: ReturnType<typeof MentionsUi.hooks.sources.on>[]) =>
  Effect.gen(function* () {
    const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
      handlers: [
        ...filesUi.hooks.map((handler) => ({ ...handler, plugin: filesUi.api.name })),
        ...skills.map((handler) => ({ ...handler, plugin: "pico/skills-ui" as const })),
        ...extra.map((handler) => ({ ...handler, plugin: "acme/groups-ui" as const })),
      ],
      commands: [],
      sidebars: [],
      tabs: [],
    });
    const run = yield* MentionsUi.hooks.sources.runner.pipe(
      Effect.provideService(UiPlugin.Loaded, {
        changes: SubscriptionRef.changes(loaded),
        openers: Stream.empty,
      }),
    );
    return yield* Stream.runHead(run(Stream.succeed([])));
  });

describe("the groups of the list of @", () => {
  it.effect("lists the Files group after the Skills group of pico/skills-ui", () =>
    Effect.gen(function* () {
      expect(yield* groupsWith([])).toStrictEqual(
        Option.some([
          { type: "pico/skills-ui/skills", title: "Skills", order: 1 },
          { type: filesSourceType, title: "Files", order: 2 },
        ]),
      );
    }),
  );

  it.effect(
    "leaves the Files group to a filter handler of another plugin, which may drop it or set its order",
    () =>
      Effect.gen(function* () {
        expect(
          yield* groupsWith([
            MentionsUi.hooks.sources.on("filter", (all) =>
              all.filter(({ title }) => title !== "Files"),
            ),
          ]),
        ).toStrictEqual(
          Option.some([{ type: "pico/skills-ui/skills", title: "Skills", order: 1 }]),
        );
        expect(
          yield* groupsWith([
            MentionsUi.hooks.sources.on("filter", (all) =>
              all.map((source) => (source.title === "Files" ? { ...source, order: 0 } : source)),
            ),
          ]),
        ).toStrictEqual(
          Option.some([
            { type: "pico/skills-ui/skills", title: "Skills", order: 1 },
            { type: filesSourceType, title: "Files", order: 0 },
          ]),
        );
      }),
  );
});

describe("the parts of a name that a query matched", () => {
  it("takes the ranges of the path that fall in the name, cut at its start, merged and in order", () => {
    expect(marksOf("src/main.ts", [{ from: 4, to: 6 }])).toStrictEqual([[0, 2]]);
    expect(marksOf("src/main.ts", [{ from: 0, to: 3 }])).toStrictEqual([]);
    expect(marksOf("src/main.ts", [{ from: 2, to: 6 }])).toStrictEqual([[0, 2]]);
    expect(
      marksOf("src/main.ts", [
        { from: 8, to: 9 },
        { from: 4, to: 6 },
        { from: 5, to: 7 },
      ]),
    ).toStrictEqual([
      [0, 3],
      [4, 5],
    ]);
    expect(marksOf("\u4f60\u597d/\u6587\u4ef6.md", [{ from: 3, to: 4 }])).toStrictEqual([[0, 1]]);
  });

  it("deals the lists in turns and drops an id it has seen", () => {
    const item = (id: string) => ({ type: "t", id, label: id });
    expect(
      inTurns([[item("a"), item("b"), item("c")], [item("d"), item("a")], []]).map(({ id }) => id),
    ).toStrictEqual(["a", "d", "b", "c"]);
  });
});
