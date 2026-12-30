import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as SubscriptionRef from "effect/SubscriptionRef";
import * as Stream from "effect/Stream";
import { MentionSource, MentionsUi } from "@usepico/mentions-ui/api";
import { skillMention } from "@usepico/skills/api";
import { SessionId } from "@usepico/transcript/api";
import { Daemon, UiPlugin } from "@usepico/ui/client";
import skillsUi from "@usepico/skills-ui/ui";
import { skillsSourceType } from "./api.ts";

const session = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1");
const skills = [
  { name: "deploy", description: "Ship it. Use after a code review", path: "/s/deploy/SKILL.md" },
  { name: "code-review", description: "Reviews a change", path: "/s/code-review/SKILL.md" },
  { name: "notes", description: "Takes notes", path: "/s/notes/SKILL.md" },
];

const serviceOf = <I, S>(context: Context.Context<never>, key: Context.Key<I, S>) =>
  Context.getUnsafe(context as unknown as Context.Context<I>, key);

const search = (
  query: string,
  call: (name: string, input: unknown) => Effect.Effect<unknown, unknown>,
) =>
  Effect.gen(function* () {
    const context = yield* Layer.build(
      (skillsUi.features as Layer.Layer<never, never, Daemon>).pipe(
        Layer.provide(
          Layer.succeed(
            Daemon,
            Daemon.of({
              call: ((action: { readonly name: string }, input: unknown) =>
                call(action.name, input)) as never,
              subscribe: () => Stream.empty,
            }),
          ),
        ),
      ),
    );
    const source = serviceOf(context, MentionSource(skillsSourceType));
    return yield* Effect.exit(
      Stream.runCollect(source.search(query, { session, workspace: null, started: true })),
    );
  }).pipe(Effect.scoped);

describe("the skills source", () => {
  it.effect(
    "asks pico/skills/list for the session and answers a skill mention of each skill's path, a name match before a description match",
    () =>
      Effect.gen(function* () {
        const asked: Array<unknown> = [];
        const call = (name: string, input: unknown) => {
          asked.push([name, input]);
          return Effect.succeed(skills);
        };
        const everything = yield* search("", call);
        expect(
          Exit.isSuccess(everything) && everything.value.flat().map(({ label }) => label),
        ).toStrictEqual(["deploy", "code-review", "notes"]);
        const ranked = yield* search("review", call);
        expect(Exit.isSuccess(ranked) && ranked.value.flat()).toStrictEqual([
          {
            type: skillMention,
            id: "/s/code-review/SKILL.md",
            label: "code-review",
            detail: "Reviews a change",
            marks: [[5, 11]],
          },
          {
            type: skillMention,
            id: "/s/deploy/SKILL.md",
            label: "deploy",
            detail: "Ship it. Use after a code review",
            marks: [],
          },
        ]);
        expect(asked[0]).toStrictEqual(["pico/skills/list", { session }]);
      }),
  );

  it.effect("fails with the message that tells pico is not connected while pico is away", () =>
    Effect.gen(function* () {
      const away = yield* search("", () => Effect.fail({ _tag: "Offline", reason: "gone" }));
      expect(Exit.isFailure(away) && String(away.cause)).toContain("pico is not connected.");
      const failed = yield* search("", () =>
        Effect.fail({ _tag: "Failed", message: "skills broke" }),
      );
      expect(Exit.isFailure(failed) && String(failed.cause)).toContain("skills broke");
    }),
  );

  it.effect("adds its source to the groups of pico/mentions-ui as Skills", () =>
    Effect.gen(function* () {
      const loaded = yield* SubscriptionRef.make<UiPlugin.Contributions>({
        handlers: skillsUi.hooks.map((handler) => ({ ...handler, plugin: skillsUi.api.name })),
        commands: [],
        sidebars: [],
        tabs: [],
      });
      const run = yield* MentionsUi.hooks.sources.runner.pipe(
        Effect.provide(
          Layer.succeed(UiPlugin.Loaded, {
            changes: SubscriptionRef.changes(loaded),
            openers: Stream.empty,
          }),
        ),
      );
      const first = yield* Stream.runHead(run(Stream.succeed([])));
      expect(first).toStrictEqual(Option.some([{ type: skillsSourceType, title: "Skills" }]));
    }),
  );
});
