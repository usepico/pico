// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { DaemonFailed } from "@usepico/ui/client";
import { noWorkspace } from "@usepico/ui/client";
import * as Fiber from "effect/Fiber";
import {
  click,
  daemonDouble,
  sessionId,
  sessionIn,
  settled,
  show,
  titled,
  treeOf,
  workspace,
} from "../test/tree.ts";
import { idle, s1, s2, s3, tab, typed, demo, site, withMessage } from "../test/drafts.ts";
import { askedOf } from "../test/unplaced.ts";

const attic = workspace(4, "attic", true);
const child = sessionId(7);

// A pico with the workspaces demo and site, s1 in demo and s2 in site, and the session s3 in none.
const home = Effect.gen(function* () {
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([demo, site]);
  yield* daemon.set.members(demo.id, [s1]);
  yield* daemon.set.members(site.id, [s2]);
  yield* daemon.set.titles([titled(s1), titled(s2), titled(s3)]);
  const startedFrom = (...near: ReadonlyArray<ReturnType<typeof tab>>) =>
    Effect.gen(function* () {
      yield* daemon.set.tabs(near);
      const fiber = yield* Effect.forkScoped(daemon.newSession);
      yield* settled(() => fiber.pollUnsafe() !== undefined);
      const session = sessionIn((yield* Fiber.join(fiber)).props);
      return { session, workspace: (yield* daemon.drafts.of(session)).start?.workspace };
    });
  return { ...daemon, startedFrom };
});

describe("New session from a conversation in no workspace", () => {
  it.effect(
    "starts in no workspace from a session the tree has confirmed to be in none, without asking pico again",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element)[0]?.[0] === "No workspace");
        yield* settled(() => false, 400);
        expect(askedOf(daemon, "pico/workspaces/of", s3)).toBe(1);
        yield* daemon.set.tabs([tab(s3)]);
        daemon.opened.length = 0;
        click(element, "nav > header > button");
        yield* settled(() => daemon.opened.length > 0);
        const session = sessionIn(daemon.opened[0]?.props);
        expect((yield* daemon.drafts.of(session)).start?.workspace).toBe(noWorkspace);
        expect(askedOf(daemon, "pico/workspaces/of", s3)).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "asks pico about a session the window has not placed yet, as the one sent a moment ago, and starts in no workspace on its answer of null",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        expect(yield* daemon.startedFrom(tab(s3))).toMatchObject({ workspace: noWorkspace });
        expect(askedOf(daemon, "pico/workspaces/of", s3)).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in no workspace from a child of a session in none and from an archived session in none, which the tree does not list there",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        yield* daemon.set.sessions([s3, child]);
        yield* daemon.set.children([{ parent: s3, child }]);
        yield* daemon.set.states([
          { session: s3, running: false, needsUser: false, archived: true },
        ]);
        yield* idle;
        expect(yield* daemon.startedFrom(tab(child))).toMatchObject({ workspace: noWorkspace });
        expect(yield* daemon.startedFrom(tab(s3))).toMatchObject({ workspace: noWorkspace });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in the workspace of a session an open workspace lists without asking pico, and in the first one for a session in an archived workspace",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        yield* daemon.set.workspaces([demo, site, attic]);
        yield* daemon.set.members(attic.id, [s3]);
        yield* idle;
        expect(yield* daemon.startedFrom(tab(s2))).toMatchObject({ workspace: site.id });
        expect(askedOf(daemon, "pico/workspaces/of", s2)).toBe(0);
        expect(yield* daemon.startedFrom(tab(s3))).toMatchObject({ workspace: demo.id });
        expect(askedOf(daemon, "pico/workspaces/of", s3)).toBe(1);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in the first workspace from a conversation pico does not have, as a discarded draft's or a deleted session's, with a tree showing the lists or none",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        expect(yield* daemon.startedFrom(tab(sessionId(9)))).toMatchObject({ workspace: demo.id });
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element)[0]?.[0] === "No workspace");
        yield* daemon.set.tabs([tab(sessionId(9))]);
        daemon.opened.length = 0;
        click(element, "nav > header > button");
        yield* settled(() => daemon.opened.length > 0);
        const session = sessionIn(daemon.opened[0]?.props);
        expect((yield* daemon.drafts.of(session)).start?.workspace).toBe(demo.id);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in no workspace from a session pico has that the lists the window holds do not have yet, as one the titles are late with or one opened from History",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element)[0]?.[0] === "No workspace");
        yield* daemon.set.sessions([sessionId(8)]);
        yield* daemon.set.tabs([tab(sessionId(8))]);
        daemon.opened.length = 0;
        click(element, "nav > header > button");
        yield* settled(() => daemon.opened.length > 0);
        const session = sessionIn(daemon.opened[0]?.props);
        expect((yield* daemon.drafts.of(session)).start?.workspace).toBe(noWorkspace);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keeps the start of a draft whose first message is on its way, whether or not pico has its session yet",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        yield* daemon.drafts.begin(sessionId(8), noWorkspace);
        yield* daemon.drafts.update(sessionId(8), withMessage("Sending"));
        expect(yield* daemon.startedFrom(tab(sessionId(8)))).toMatchObject({
          workspace: noWorkspace,
        });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in the first workspace when pico fails or does not answer within the bound, and when no conversation is in use",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        const failure: DaemonFailed = { _tag: "Offline", reason: "pico/server stopped" };
        daemon.answer("pico/workspaces/of", () => Effect.fail(failure));
        expect(yield* daemon.startedFrom(tab(s3))).toMatchObject({ workspace: demo.id });
        daemon.answer("pico/workspaces/of", () => Effect.never);
        expect(yield* daemon.startedFrom(tab(s3))).toMatchObject({ workspace: demo.id });
        expect(yield* daemon.startedFrom()).toMatchObject({ workspace: demo.id });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "starts in no workspace from a draft that chose none, with text or blank, and a blank one stays the same draft",
    () =>
      Effect.gen(function* () {
        const daemon = yield* home;
        yield* daemon.drafts.begin(s3, noWorkspace);
        yield* daemon.drafts.update(s3, typed("hello"));
        const next = yield* daemon.startedFrom(tab(s3));
        expect(next.workspace).toBe(noWorkspace);
        expect(next.session).not.toBe(s3);
        const again = yield* daemon.startedFrom(tab(next.session));
        expect(again).toStrictEqual(next);
        expect(askedOf(daemon, "pico/workspaces/of", s3)).toBe(0);
      }).pipe(Effect.scoped),
  );
});
