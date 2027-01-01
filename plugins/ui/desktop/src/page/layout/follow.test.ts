// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as Queue from "effect/Queue";
import * as Stream from "effect/Stream";
import { SessionId } from "@usepico/transcript/api";
import { Drafts } from "@usepico/ui/client";
import { memoryDrafts } from "@usepico/ui/testing";
import { WorkspaceId } from "@usepico/workspaces/api";
import {
  deviceStore,
  hello,
  layoutKey,
  settled,
  shownIn,
  showWith,
  stored,
} from "../../../test/spaces.ts";

const [old, fresh] = [
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T1"),
  SessionId.make("01KDVDNA006WS0A7AS7VS1T4T2"),
];
const workspace = WorkspaceId.make("01KDVDNA006WS0A7AS7VS1W0W1");

const open = (
  requests: Queue.Enqueue<{ feature: string; props: unknown; where: "tab"; caller: null }>,
  name: string,
) => Queue.offer(requests, { feature: hello, props: { name }, where: "tab", caller: null });

describe("a tab of a draft that moved to another id", () => {
  it.effect(
    "shows the draft at its new id in the place it had, saves that layout, and leaves the other tabs as they are",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* open(window.requests, "other");
        yield* open(window.requests, old);
        yield* settled(() => shownIn(window.container).panels[0]?.length === 2);
        yield* drafts.begin(old, workspace);
        yield* drafts.move(old, fresh);
        yield* settled(() => window.container.textContent?.includes(`Hello ${fresh}`) === true);
        const text = window.container.textContent ?? "";
        expect([text.includes(`Hello ${old}`), text.includes("Hello other")]).toStrictEqual([
          false,
          true,
        ]);
        expect(shownIn(window.container).panels).toStrictEqual([[hello, hello]]);
        yield* stored((json) => json.includes(fresh) && !json.includes(old));
        const layout = yield* Effect.flatMap(KeyValueStore.KeyValueStore, (store) =>
          store.get(layoutKey),
        );
        expect([layout?.includes(fresh), layout?.includes(old)]).toStrictEqual([true, false]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("is repaired at start from the draft that remembers the id it came from", () =>
    Effect.gen(function* () {
      const first = yield* showWith((plugins) => Stream.make(plugins));
      yield* open(first.requests, old);
      yield* settled(() => shownIn(first.container).panels[0]?.length === 1);
      yield* stored((json) => json.includes(old));
      yield* first.close;

      const context = yield* Layer.build(memoryDrafts());
      const drafts = Context.get(context, Drafts);
      yield* drafts.begin(old, workspace);
      yield* drafts.move(old, fresh);
      const second = yield* showWith(
        (plugins) => Stream.make(plugins),
        Layer.succeedContext(context),
      );
      yield* settled(() => second.container.textContent?.includes(`Hello ${fresh}`) === true);
      expect(second.container.textContent?.includes(`Hello ${old}`)).toBe(false);
      expect(shownIn(second.container).panels).toStrictEqual([[hello]]);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps the focus in the field of the tab that had it", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(memoryDrafts());
      const drafts = Context.get(context, Drafts);
      const window = yield* showWith(
        (plugins) => Stream.make(plugins),
        Layer.succeedContext(context),
      );
      yield* open(window.requests, old);
      yield* settled(() => window.container.querySelector("[aria-label=Greeting]") !== null);
      window.container.querySelector<HTMLElement>("[aria-label=Greeting]")?.focus();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Greeting");
      yield* drafts.begin(old, workspace);
      yield* drafts.move(old, fresh);
      yield* settled(() => window.container.textContent?.includes(`Hello ${fresh}`) === true);
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Greeting");
      expect(window.container.contains(document.activeElement)).toBe(true);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect("keeps the focus on a field that is not the home of the tab that had it", () =>
    Effect.gen(function* () {
      const context = yield* Layer.build(memoryDrafts());
      const drafts = Context.get(context, Drafts);
      const window = yield* showWith(
        (plugins) => Stream.make(plugins),
        Layer.succeedContext(context),
      );
      yield* Queue.offer(window.requests, {
        feature: hello,
        props: { name: old, times: "2" },
        where: "tab",
        caller: null,
      });
      yield* settled(() => window.container.querySelector("[aria-label=Subject]") !== null);
      window.container.querySelector<HTMLElement>("[aria-label=Subject]")?.focus();
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Subject");
      yield* drafts.begin(old, workspace);
      yield* drafts.move(old, fresh);
      yield* settled(() => window.container.textContent?.includes(`Hello ${fresh}`) === true);
      expect(document.activeElement?.getAttribute("aria-label")).toBe("Subject");
      expect(window.container.contains(document.activeElement)).toBe(true);
    }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "gives a field of lines the selection it had across the lines when the tab builds again",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* Queue.offer(window.requests, {
          feature: hello,
          props: { name: old, times: "2" },
          where: "tab",
          caller: null,
        });
        const notes = () => window.container.querySelector<HTMLElement>("[aria-label=Notes]");
        yield* settled(() => notes() !== null);
        const lines = notes()?.querySelectorAll("p");
        const [first, second] = [lines?.[0]?.firstChild, lines?.[1]?.firstChild];
        if (first == null || second == null) throw new Error("no lines");
        const before = notes();
        notes()?.focus();
        getSelection()?.setBaseAndExtent(first, 3, second, 4);
        yield* drafts.begin(old, workspace);
        yield* drafts.move(old, fresh);
        yield* settled(() => window.container.textContent?.includes(`Hello ${fresh}`) === true);
        yield* settled(() => document.activeElement === notes());
        expect(before === notes()).toBe(false);
        const selection = getSelection();
        const text = (node: Node | null | undefined) => node?.parentElement?.textContent;
        expect(
          [selection?.anchorNode, selection?.focusNode].map((node) =>
            notes()?.contains(node ?? null),
          ),
        ).toStrictEqual([true, true]);
        expect([
          text(selection?.anchorNode),
          selection?.anchorOffset,
          text(selection?.focusNode),
          selection?.focusOffset,
        ]).toStrictEqual(["first line", 3, "second line", 4]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "counts an element the user cannot edit in a line as one character when it gives a field its selection back",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        yield* Queue.offer(window.requests, {
          feature: hello,
          props: { name: old, times: "3" },
          where: "tab",
          caller: null,
        });
        const notes = () => window.container.querySelector<HTMLElement>("[aria-label=Notes]");
        yield* settled(() => notes() !== null);
        const second = notes()?.querySelectorAll("p")[1];
        const after = second?.lastChild;
        if (after == null) throw new Error("no line");
        notes()?.focus();
        getSelection()?.setBaseAndExtent(second ?? after, 2, after, 3);
        yield* drafts.begin(old, workspace);
        yield* drafts.move(old, fresh);
        yield* settled(() => window.container.textContent?.includes(`Hello ${fresh}`) === true);
        yield* settled(() => document.activeElement === notes());
        const selection = getSelection();
        const line = notes()?.querySelectorAll("p")[1];
        expect([
          selection?.anchorNode === line?.lastChild,
          selection?.anchorOffset,
          selection?.focusNode === line?.lastChild,
          selection?.focusOffset,
        ]).toStrictEqual([true, 0, true, 3]);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );

  it.effect(
    "follows each of several moves made while it is busy with the first, and one of an id that is no longer a draft's, also through two moves",
    () =>
      Effect.gen(function* () {
        const context = yield* Layer.build(memoryDrafts());
        const drafts = Context.get(context, Drafts);
        const window = yield* showWith(
          (plugins) => Stream.make(plugins),
          Layer.succeedContext(context),
        );
        const ids = [1, 2, 3].map((n) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`));
        const next = [4, 5, 6].map((n) => SessionId.make(`01KDVDNA006WS0A7AS7VS1T4T${n}`));
        const last = SessionId.make("01KDVDNA006WS0A7AS7VS1T4T7");
        for (const id of ids) yield* open(window.requests, id);
        yield* settled(() => shownIn(window.container).panels[0]?.length === 3);
        for (const [at, id] of ids.entries()) {
          yield* drafts.begin(id, workspace);
          yield* drafts.move(id, next[at] ?? id);
        }
        yield* drafts.move(next[0] ?? old, last);
        yield* drafts.discard(next[2] ?? old);
        yield* settled(() => (window.container.textContent ?? "").includes(`Hello ${last}`));
        yield* settled(() => (window.container.textContent ?? "").includes(`Hello ${next[1]}`));
        yield* settled(() => (window.container.textContent ?? "").includes(`Hello ${next[2]}`));
        const text = window.container.textContent ?? "";
        expect(ids.some((id) => text.includes(`Hello ${id}`))).toBe(false);
      }).pipe(Effect.provide(deviceStore), Effect.scoped),
  );
});
