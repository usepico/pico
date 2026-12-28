// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stream from "effect/Stream";
import { SessionId } from "@usepico/transcript/api";
import { InputId } from "@usepico/loop/api";
import { DraftMessageState, Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import { deviceStore, pick, settled, showWith, shownIn } from "../../../../test/spaces.ts";
import {
  chipOf,
  disabledIn,
  middleClick,
  open,
  rightClick,
  tabOf,
  tabs,
} from "../../../../test/closed.ts";

const [session, fresh, sent] = [
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2"),
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T3"),
];
const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

describe("reopening a tab that showed a blank draft", () => {
  it.effect(
    "brings the draft back as it was, at its new id when it moved meanwhile, and never begins a draft for a session pico has",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* open(window, "Ada");
        for (const id of [session, sent]) {
          yield* drafts.begin(id, workspace);
          yield* open(window, id);
        }
        yield* settled(() => tabs(window.container)[0]?.length === 3);
        yield* Effect.yieldNow;

        middleClick(tabOf(window.container, session));
        yield* settled(() => tabs(window.container)[0]?.length === 2);
        yield* drafts.discard(session);
        expect((yield* drafts.of(session)).start).toBeNull();
        rightClick(tabOf(window.container, "Ada"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 3);
        yield* settled(() => true);
        expect((yield* drafts.of(session)).start).toStrictEqual({ workspace, model: null });

        middleClick(tabOf(window.container, session));
        yield* settled(() => tabs(window.container)[0]?.length === 2);
        yield* drafts.move(session, fresh);
        yield* drafts.discard(fresh);
        expect((yield* drafts.of(fresh)).start).toBeNull();
        rightClick(tabOf(window.container, "Ada"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 3);
        expect(tabs(window.container)[0]).toContain(`Hello ${fresh}`);
        expect((yield* drafts.of(fresh)).start).toStrictEqual({ workspace, model: null });

        middleClick(tabOf(window.container, sent));
        yield* settled(() => tabs(window.container)[0]?.length === 2);
        yield* drafts.update(sent, (draft) => ({ ...draft, start: null, text: "sent" }));
        yield* Effect.yieldNow;
        yield* drafts.update(sent, (draft) => ({ ...draft, text: "" }));
        yield* Effect.yieldNow;
        rightClick(tabOf(window.container, "Ada"));
        pick(window.container, "Reopen closed tab");
        yield* settled(() => tabs(window.container)[0]?.length === 3);
        expect((yield* drafts.of(sent)).start).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "is found by its id when a draft changes meanwhile: the notice reopens the Space once, and a draft sent meanwhile stays sent",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* open(window, "Ada");
        for (const id of [session, sent]) {
          yield* drafts.begin(id, workspace);
          yield* open(window, id, "space");
        }
        yield* settled(() => shownIn(window.container).spaces.length === 3);
        yield* Effect.yieldNow;

        middleClick(chipOf(window.container, "Space 2"));
        yield* drafts.update(fresh, (draft) => ({ ...draft, text: "typed" }));
        yield* Effect.yieldNow;
        window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
        yield* settled(() => shownIn(window.container).spaces.length === 3);
        yield* settled(() => true);
        rightClick(tabOf(window.container, "Ada"));
        expect(disabledIn(window.container)).toContain("Reopen closed tab");
        pick(window.container, "Reopen closed tab");
        expect(shownIn(window.container).spaces).toHaveLength(3);

        middleClick(chipOf(window.container, "Space 3"));
        yield* drafts.update(sent, (draft) => ({ ...draft, start: null, text: "sent" }));
        yield* drafts.update(sent, (draft) => ({ ...draft, text: "" }));
        yield* Effect.yieldNow;
        window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
        yield* settled(() => shownIn(window.container).spaces.length === 3);
        yield* settled(() => true);
        expect((yield* drafts.of(sent)).start).toBeNull();
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "reopens a Space from its notice with the draft at its new id when it moved meanwhile",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* open(window, "Ada");
        yield* drafts.begin(session, workspace);
        yield* open(window, session, "space");
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        yield* Effect.yieldNow;

        middleClick(chipOf(window.container, "Space 2"));
        yield* settled(() => shownIn(window.container).spaces.length === 1);
        yield* drafts.move(session, fresh);
        yield* Effect.yieldNow;
        window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
        yield* settled(() => shownIn(window.container).spaces.length === 2);
        yield* settled(() =>
          tabs(window.container).some((labels) => labels.includes(`Hello ${fresh}`)),
        );
        expect(tabs(window.container).flat()).not.toContain(`Hello ${session}`);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("never begins the draft of a message that is on its way", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(memoryDrafts());
      const drafts = Context.get(context, Drafts);
      const window = yield* showWith(
        (plugins) => Stream.make(plugins),
        Layer.succeedContext(context),
      );
      yield* open(window, "Ada");
      yield* drafts.begin(sent, workspace);
      yield* open(window, sent, "space");
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      yield* Effect.yieldNow;
      middleClick(chipOf(window.container, "Space 2"));
      yield* drafts.update(sent, (draft) => ({
        ...draft,
        messages: [
          {
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
            text: "hi",
            images: [],
            state: DraftMessageState.Sending(),
          },
        ],
      }));
      yield* Effect.yieldNow;
      yield* drafts.update(sent, (draft) => ({ ...draft, start: null, messages: [] }));
      yield* Effect.yieldNow;
      window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      yield* settled(() => true);
      expect((yield* drafts.of(sent)).start).toBeNull();
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("begins the draft of a send that failed and was discarded again", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(memoryDrafts());
      const drafts = Context.get(context, Drafts);
      const window = yield* showWith(
        (plugins) => Stream.make(plugins),
        Layer.succeedContext(context),
      );
      yield* open(window, "Ada");
      yield* drafts.begin(sent, workspace);
      yield* open(window, sent, "space");
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      yield* Effect.yieldNow;
      middleClick(chipOf(window.container, "Space 2"));
      yield* drafts.update(sent, (draft) => ({
        ...draft,
        messages: [
          {
            id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
            text: "hi",
            images: [],
            state: DraftMessageState.Sending(),
          },
        ],
      }));
      yield* Effect.yieldNow;
      yield* drafts.update(sent, (draft) => ({ ...draft, messages: [] }));
      yield* Effect.yieldNow;
      yield* drafts.discard(sent);
      window.container.querySelector<HTMLElement>(".pico-notice button")?.click();
      yield* settled(() => shownIn(window.container).spaces.length === 2);
      yield* settled(() => true);
      expect((yield* drafts.of(sent)).start).toStrictEqual({ workspace, model: null });
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
