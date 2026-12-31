// @vitest-environment happy-dom
import { expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Layer from "effect/Layer";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { automationMention } from "@usepico/automation/api";
import { automationMentionsType } from "@usepico/automation-ui/api";
import automationUi from "@usepico/automation-ui/ui";
import { MentionSource } from "@usepico/mentions-ui/api";
import { picoDouble, settled } from "../test/automation.ts";

const overview = (automation: string) => ({
  automation,
  crons: [],
  cronsOn: false,
  next: null,
  running: [],
  last: null,
});

const where = { session: "01KDVDNA006WS0A7AS7VS1T4T1" as never, workspace: null, started: false };

const searched = (query: string) =>
  Effect.gen(function* () {
    const pico = picoDouble();
    const context = yield* Layer.build(pico.layer);
    const source = Option.getOrThrow(
      Context.getOption(context, MentionSource(automationMentionsType)),
    );
    const found = yield* Effect.forkScoped(
      Effect.map(Stream.runHead(source.search(query, where)), Option.getOrUndefined),
    );
    yield* pico.overview([overview("acme/ci/check"), overview("acme/ci/merge")]);
    yield* settled();
    return { items: yield* Fiber.join(found), pico };
  });

it.effect("lists every automation for an empty query, by its short name beside its plugin", () =>
  Effect.gen(function* () {
    const { items } = yield* searched("");
    expect(items).toStrictEqual([
      {
        type: automationMention,
        id: "acme/ci/check",
        label: "check",
        detail: "acme/ci",
        marks: [],
      },
      {
        type: automationMention,
        id: "acme/ci/merge",
        label: "merge",
        detail: "acme/ci",
        marks: [],
      },
    ]);
  }).pipe(Effect.scoped),
);

it.effect("finds an automation by the words typed, marking them in its name", () =>
  Effect.gen(function* () {
    const { items } = yield* searched("check");
    expect(items).toStrictEqual([
      {
        type: automationMention,
        id: "acme/ci/check",
        label: "check",
        detail: "acme/ci",
        marks: [[0, 5]],
      },
    ]);
  }).pipe(Effect.scoped),
);

it.effect("says pico is not connected while it has no overviews", () =>
  Effect.gen(function* () {
    const pico = picoDouble();
    pico.state.connected = false;
    const context = yield* Layer.build(pico.layer);
    const source = Option.getOrThrow(
      Context.getOption(context, MentionSource(automationMentionsType)),
    );
    const failed = yield* Effect.forkScoped(Effect.flip(Stream.runHead(source.search("", where))));
    yield* settled();
    expect((yield* Fiber.join(failed)).message).toBe("pico is not connected.");
  }).pipe(Effect.scoped),
);

it("lists its group last, with order 4", () => {
  const listed = automationUi.hooks
    .filter((each) => each.hook === "pico/mentions-ui/sources")
    .flatMap(({ run }) => run([]) as ReadonlyArray<{ type: string; title: string; order: number }>);
  expect(listed).toStrictEqual([
    { type: "pico/automation-ui/automation-mentions", title: "Automations", order: 4 },
  ]);
});
