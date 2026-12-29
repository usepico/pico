import { describe, expect, it } from "@effect/vitest";
import * as Array from "effect/Array";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import conversationUi from "@usepico/conversation-ui/ui";
import { type Tabs, type UiPlugin } from "@usepico/ui/client";
import { memoryTabs } from "@usepico/ui/testing";

const conversation = "pico/conversation-ui/conversation";
const session = (id: string) => ({ feature: conversation, props: { session: id } });
const settings = { feature: "pico/settings-ui/settings", props: {} };

const focus = Option.getOrThrow(
  Array.findFirst(conversationUi.commands, ({ id }) => id === "pico/conversation-ui/focus-message"),
);
const needsTabs = focus.run as Effect.Effect<UiPlugin.Opened | null, UiPlugin.CommandFailed, Tabs>;

const runWith = (near: ReadonlyArray<{ feature: string; props: unknown }>) =>
  Effect.exit(
    Effect.provide(
      needsTabs,
      memoryTabs(Stream.make({ near, others: [session("elsewhere")], panel: near, sidebar: null })),
    ),
  );

describe("the command that focuses the message field", () => {
  it("is named under its plugin and bound to Mod+L in every sidebar", () => {
    const bindings = conversationUi.hooks
      .filter(({ hook }) => hook === "pico/keys-ui/bindings")
      .flatMap(({ run }) => run([]) as ReadonlyArray<unknown>);
    expect(bindings).toStrictEqual([
      { key: "Mod+L", command: "pico/conversation-ui/focus-message" },
    ]);
    expect([focus.id, focus.label]).toStrictEqual([
      "pico/conversation-ui/focus-message",
      "Focus message field",
    ]);
  });

  it.effect(
    "shows the first session tab of the Space as a key does, whether or not a tab of another kind comes first",
    () =>
      Effect.gen(function* () {
        const first = yield* runWith([session("harbor"), settings, session("dock")]);
        expect(first).toStrictEqual(
          Exit.succeed({ ...session("harbor"), where: "tab", focus: true }),
        );
        const behind = yield* runWith([settings, session("dock")]);
        expect(behind).toStrictEqual(
          Exit.succeed({ ...session("dock"), where: "tab", focus: true }),
        );
      }),
  );

  it.effect("opens nothing and says so when the Space has no session tab", () =>
    Effect.gen(function* () {
      const exit = yield* runWith([settings]);
      expect(Exit.isFailure(exit) ? exit.cause.toString() : "").toContain(
        "Open a session to write in it.",
      );
    }),
  );
});
