// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import { SessionId } from "@usepico/transcript/api";
import { daemonDouble, labelsSeen, settled, show, treeOf } from "../test/tree.ts";
import {
  a,
  askedOf,
  attic,
  b,
  c,
  cache,
  harbor,
  harborWithA,
  headingsSeen,
  named,
  noWorkspace,
} from "../test/unplaced.ts";

describe("the questions about sessions in no workspace", () => {
  it.effect("stay out of the tree while pico fails the question, which it asks again", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      daemon.answer("pico/workspaces/of", () => Effect.fail({ _tag: "Failed", message: "busy" }));
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      const element = yield* show(daemon.layer);
      const seen = yield* headingsSeen(element);
      yield* settled(() => askedOf(daemon, "pico/workspaces/of", b) >= 3, 1_000);
      expect(askedOf(daemon, "pico/workspaces/of", b)).toBeGreaterThanOrEqual(3);
      expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
      expect(seen.has(noWorkspace)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect.each(["pico/workspaces/of", "pico/sessions/parent"])(
    "show a session when pico fails %s once and no list changes after",
    (action) =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        let failures = 0;
        daemon.answer(action, ({ session }) =>
          session === b && failures++ === 0
            ? Effect.fail({ _tag: "Failed", message: "busy" })
            : Effect.succeed(null),
        );
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => failures >= 1 && treeOf(element).length === 1);
        expect(failures).toBe(1);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        expect(askedOf(daemon, action, b)).toBe(2);
      }).pipe(Effect.scoped),
  );

  it.effect("stop asking about a session that left the lists while pico fails the question", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      daemon.answer("pico/workspaces/of", () => Effect.fail({ _tag: "Failed", message: "busy" }));
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      yield* show(daemon.layer);
      yield* settled(() => askedOf(daemon, "pico/workspaces/of", b) >= 1);
      yield* daemon.set.members(harbor.id, [a, b]);
      yield* settled(() => false, 100);
      const after = askedOf(daemon, "pico/workspaces/of", b);
      yield* settled(() => false, 400);
      expect(after).toBeGreaterThanOrEqual(1);
      expect(askedOf(daemon, "pico/workspaces/of", b)).toBe(after);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "do not show a session that the archived workspaces placed while pico was answering",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.workspaces([harbor, attic]);
        yield* daemon.set.members(attic.id, [b]);
        yield* daemon.set.closedWorkspaces("held");
        const release = yield* Deferred.make<void>();
        daemon.answer("pico/workspaces/of", () => Effect.as(Deferred.await(release), null));
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => askedOf(daemon, "pico/workspaces/of", b) === 1);
        expect(askedOf(daemon, "pico/workspaces/of", b)).toBe(1);
        const seen = yield* headingsSeen(element);
        yield* daemon.set.closedWorkspaces("listed");
        yield* settled(() => false, 40);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => false, 100);
        expect(seen.has(noWorkspace)).toBe(false);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are asked about once, however often the lists change, and never in more than 16 questions at a time",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        const free = Array.from({ length: 40 }, (_, n) =>
          SessionId.make(`01KDVDNA006WS0A7AS7VS1V${String(n).padStart(3, "0")}`),
        );
        let running = 0;
        let most = 0;
        daemon.answer("pico/workspaces/of", ({ session }) =>
          Effect.gen(function* () {
            running += 1;
            most = Math.max(most, running);
            yield* Effect.sleep("20 millis");
            running -= 1;
            return free.includes(session as SessionId) ? attic : null;
          }),
        );
        const titles = [named(a, "Title A"), ...free.map((id) => named(id, `Old ${id.slice(-3)}`))];
        yield* daemon.set.titles(titles);
        const element = yield* show(daemon.layer);
        yield* settled(() => false, 300);
        yield* daemon.set.titles([...titles, named(b, "Another")]);
        yield* settled(() => false, 300);
        yield* daemon.set.titles([...titles, named(b, "Another"), named(c, "More")]);
        yield* settled(() => false, 300);
        const asked = daemon.called.filter(({ name }) => name === "pico/workspaces/of");
        expect(asked.length).toBe(40 + 2);
        expect(most).toBe(16);
        expect(treeOf(element)[0]?.slice(0, 1)).toStrictEqual([noWorkspace]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are not asked about when they are in an archived workspace, and are asked about after a moment when pico does not list the archived workspaces",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.workspaces([harbor, attic]);
        yield* daemon.set.members(attic.id, [c]);
        yield* daemon.set.closedWorkspaces("held");
        yield* daemon.set.titles([named(a, "Title A"), named(c, "Title C"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => false, 20);
        yield* daemon.set.closedWorkspaces("listed");
        yield* settled(() => treeOf(element).length === 2);
        yield* settled(() => false, 200);
        const asked = () =>
          daemon.called
            .filter(({ name }) => name === "pico/workspaces/of")
            .map(({ input }) => input["session"]);
        expect(asked()).toStrictEqual([b]);

        const other = yield* daemonDouble;
        yield* other.set.workspaces([harbor, attic]);
        yield* other.set.members(harbor.id, [a]);
        yield* other.set.members(attic.id, [c]);
        yield* other.set.closedWorkspaces("held");
        yield* other.set.titles([named(a, "Title A"), named(c, "Title C"), cache]);
        const second = yield* show(other.layer);
        yield* settled(() => false, 40);
        expect(other.called.filter(({ name }) => name === "pico/workspaces/of")).toStrictEqual([]);
        yield* settled(() => treeOf(second).length === 2);
        expect(treeOf(second)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        expect(other.called.filter(({ name }) => name === "pico/workspaces/of")).toHaveLength(2);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ask about the sessions of archived workspaces after a moment when the list of archived workspaces fails, and show only the ones in no workspace",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.workspaces([harbor, attic]);
        yield* daemon.set.members(attic.id, [c]);
        yield* daemon.set.closedWorkspaces("failed");
        yield* daemon.set.titles([named(a, "Title A"), named(c, "Title C"), cache]);
        const element = yield* show(daemon.layer);
        const seen = yield* labelsSeen(element);
        yield* settled(() => treeOf(element).length === 1);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        expect(askedOf(daemon, "pico/workspaces/of", b)).toBe(0);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        yield* settled(() => false, 100);
        expect(askedOf(daemon, "pico/workspaces/of", c)).toBe(1);
        expect([...seen].filter((label) => label.includes("Title C"))).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "do not show a session that joined a workspace and whose workspace was archived while pico was answering, even when the archived list never comes",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.closedWorkspaces("held");
        const release = yield* Deferred.make<void>();
        let first = true;
        daemon.answer("pico/workspaces/of", ({ session }) =>
          session === b && first
            ? Effect.gen(function* () {
                first = false;
                yield* Deferred.await(release);
                return null;
              })
            : Effect.succeed(null),
        );
        daemon.answer("pico/sessions/parent", () => Effect.succeed(null));
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        const seen = yield* headingsSeen(element);
        yield* settled(() => askedOf(daemon, "pico/workspaces/of", b) === 1);
        yield* daemon.set.members(harbor.id, [a, b]);
        yield* daemon.set.workspaces([{ ...harbor, archived: true }]);
        yield* settled(() => treeOf(element).length === 0);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => false, 600);
        expect(seen.has(noWorkspace)).toBe(false);
        expect(treeOf(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ask again for a session that left the lists and returned while its failed answer was on the way",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        const release = yield* Deferred.make<void>();
        let first = true;
        daemon.answer("pico/workspaces/of", ({ session }) =>
          session === b && first
            ? Effect.gen(function* () {
                first = false;
                yield* Deferred.await(release);
                return yield* Effect.fail({ _tag: "Failed", message: "busy" } as const);
              })
            : Effect.succeed(null),
        );
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => askedOf(daemon, "pico/workspaces/of", b) === 1);
        yield* daemon.set.titles([named(a, "Title A")]);
        yield* settled(() => false, 5);
        yield* Deferred.succeed(release, undefined);
        for (let i = 0; i < 50; i++) yield* Effect.yieldNow;
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        yield* settled(() => treeOf(element).length === 2, 3_000);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        expect(askedOf(daemon, "pico/workspaces/of", b)).toBe(2);
      }).pipe(Effect.scoped),
  );
});
