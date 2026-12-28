import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import { expect } from "@effect/vitest";
import { InputId } from "@usepico/loop/api";
import {
  type Draft,
  DraftImageId,
  DraftMessageState,
  type ShownTab,
  type UiPlugin,
} from "@usepico/ui/client";
import type { Element as DomElement, Window } from "happy-dom";
import { daemonDouble, sessionId, settled, show, titled, treeOf, workspace } from "./tree.ts";

export const [s1, s2, s3, s4] = [sessionId(1), sessionId(2), sessionId(3), sessionId(4)];
export const [demo, site, shop] = [
  workspace(1, "demo"),
  workspace(2, "site"),
  workspace(3, "shop"),
];

export const tab = (session: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
});
export const phones = { feature: "pico/relay-ui/phones", props: {} };

export const typed = (text: string) => (draft: Draft) => ({ ...draft, text });
export const image = { id: DraftImageId.make("a"), name: "a.png" };
export const withMessage = (tag: "Sending" | "Failed") => (draft: Draft) => ({
  ...draft,
  text: "",
  messages: [
    {
      id: InputId.make("01KDVDNAZ9GMVY4WD7SY5WV001"),
      text: "hello",
      images: [],
      state:
        tag === "Sending"
          ? DraftMessageState.Sending()
          : DraftMessageState.Failed({ reason: "pico/server stopped" }),
    },
  ],
});

export const idle = settled(() => false);
// What the opener answers once the test clock has let its lists load.
export const opening = (opener: UiPlugin.Opener, panel: ReadonlyArray<ShownTab>) =>
  Effect.gen(function* () {
    const fiber = yield* Effect.forkScoped(opener.open(panel));
    yield* settled(() => fiber.pollUnsafe() !== undefined);
    return yield* Fiber.join(fiber);
  });
export const dom = globalThis as unknown as Window;
export const focused = () => dom.document.activeElement?.textContent;

// The tree of a pico with the workspaces demo, with s1 in it, and site.
export const tree = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([demo, site]);
  yield* daemon.set.members(demo.id, [s1]);
  yield* daemon.set.titles([titled(s1)]);
  const element = yield* show(daemon.layer);
  yield* settled(() => treeOf(element).length === 2);
  return { ...daemon, element };
});

export const shows = (element: DomElement, wanted: ReturnType<typeof treeOf>) =>
  Effect.gen(function* () {
    yield* settled(() => JSON.stringify(treeOf(element)) === JSON.stringify(wanted));
    expect(treeOf(element)).toStrictEqual(wanted);
  });
