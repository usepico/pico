// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Fiber from "effect/Fiber";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { SessionId } from "@usepico/transcript/api";
import type { Element as DomElement, Window } from "happy-dom";
import { sessionsType } from "./api.ts";
import {
  daemonDouble,
  Device,
  labelsSeen,
  newDevice,
  Plugins,
  sessionId,
  settled,
  show,
  stored,
  treeOf,
  workspace,
} from "../test/tree.ts";
import { withMessage } from "../test/drafts.ts";
import { extend, loadedWith, plugin } from "../test/groups.ts";

const dom = globalThis as unknown as Window;

const harbor = workspace(1, "harbor");
const attic = workspace(2, "attic", true);
const [a, b, c, d] = [1, 2, 3, 4].map(sessionId) as [SessionId, SessionId, SessionId, SessionId];
const named = (session: SessionId, title: string | null) => ({ session, title });
const cache = named(b, "Cache notes");
const noWorkspace = "No workspace";

// Every heading the element draws from now on, at each change.
const headingsSeen = (element: DomElement) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const seen = new Set<string>();
      const record = () => {
        for (const heading of element.querySelectorAll("h2")) seen.add(heading.textContent);
      };
      const observer = new dom.MutationObserver(record);
      observer.observe(element as never, { subtree: true, childList: true, characterData: true });
      record();
      return { seen, observer };
    }),
    ({ observer }) => Effect.sync(() => observer.disconnect()),
  ).pipe(Effect.map(({ seen }) => seen));

const harborWithA = Effect.gen(function* () {
  dom.localStorage.clear();
  const daemon = yield* daemonDouble;
  yield* daemon.set.workspaces([harbor]);
  yield* daemon.set.members(harbor.id, [a]);
  return daemon;
});

describe("sessions in no workspace", () => {
  it.effect(
    "are listed under No workspace above the workspaces once pico says they have none",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        const asked = daemon.called
          .filter(({ name }) => name.startsWith("pico/"))
          .map(({ name, input }) => `${name} ${String(input["session"]).at(-1)}`);
        expect(asked.toSorted()).toStrictEqual([
          `pico/sessions/parent ${b.at(-1)}`,
          `pico/workspaces/of ${b.at(-1)}`,
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect("go under Pinned when pinned, and leave no empty heading", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      yield* daemon.set.pins([b]);
      const element = yield* show(daemon.layer);
      yield* settled(() => treeOf(element).length === 2);
      expect(treeOf(element)).toStrictEqual([
        ["Pinned", "Cache notes"],
        ["harbor", "Title A"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("leave no heading when every session is in a workspace or archived", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      yield* daemon.set.states([{ session: b, running: false, needsUser: false, archived: true }]);
      const element = yield* show(daemon.layer);
      const seen = yield* headingsSeen(element);
      yield* settled(() => false, 40);
      expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
      expect(seen.has(noWorkspace)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "show in Recent of Needs you first, and in Needs you while they ask, with no heading of their own",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        dom.localStorage.setItem("pico/workspaces-ui/grouping", "needs-you");
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        yield* daemon.set.unread([{ session: b, mark: "needs you", readThrough: 0 }]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 2);
        const outline = treeOf(element);
        expect(outline.map(([heading]) => String(heading))).toStrictEqual([
          expect.stringContaining("Needs you"),
          expect.stringContaining("Recent"),
        ]);
        expect(outline.map(([, ...rows]) => rows)).toStrictEqual([
          ["Cache notes Needs you"],
          ["Title A"],
        ]);
        yield* daemon.set.unread([]);
        yield* settled(() => treeOf(element).length === 1);
        expect(treeOf(element)[0]?.slice(1)).toStrictEqual(["Cache notes", "Title A"]);
        dom.localStorage.clear();
      }).pipe(Effect.scoped),
  );

  it.effect(
    "wait for pico's answer without holding back the rest of the tree, and stay unlisted while it fails",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        const release = yield* Deferred.make<void>();
        daemon.answer("pico/workspaces/of", () => Effect.as(Deferred.await(release), null));
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 1);
        yield* settled(() => false, 40);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "Cache notes"]);
      }).pipe(Effect.scoped),
  );

  it.effect("stay out of the tree when pico fails the question", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      daemon.answer("pico/workspaces/of", () => Effect.fail({ _tag: "Failed", message: "busy" }));
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      const element = yield* show(daemon.layer);
      const seen = yield* headingsSeen(element);
      yield* settled(() => false, 60);
      expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
      expect(seen.has(noWorkspace)).toBe(false);
    }).pipe(Effect.scoped),
  );

  it.effect("are listed together when many answers come at once, not one list for each", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      const many = Array.from({ length: 30 }, (_, n) =>
        SessionId.make(`01KDVDNA006WS0A7AS7VS1V${String(n).padStart(3, "0")}`),
      );
      yield* daemon.set.titles([
        named(a, "Title A"),
        ...many.map((id) => named(id, `Free ${id.slice(-3)}`)),
      ]);
      const answers = yield* Effect.forkScoped(
        daemon.searchStream(sessionsType, "Free").pipe(
          Stream.takeUntil((answer) => answer.length === 20),
          Stream.runCollect,
        ),
      );
      yield* settled(() => false, 100);
      const lists = yield* Fiber.join(answers);
      expect(lists.at(-1)).toHaveLength(20);
      expect(lists.length).toBeLessThanOrEqual(4);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "never show a session of an archived workspace, at any frame, while workspaces archive and return",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.workspaces([harbor, attic]);
        yield* daemon.set.members(attic.id, [c]);
        yield* daemon.set.titles([named(a, "Title A"), named(c, "Title C")]);
        const element = yield* show(daemon.layer);
        const seen = yield* headingsSeen(element);
        yield* settled(() => treeOf(element).length === 1);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        yield* daemon.set.workspaces([{ ...harbor, archived: true }, attic]);
        yield* settled(() => treeOf(element).length === 0);
        yield* settled(() => false, 40);
        yield* daemon.set.workspaces([harbor, attic]);
        yield* settled(() => treeOf(element).length === 1);
        yield* settled(() => false, 40);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        expect(seen.has(noWorkspace)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never show the child of a session, also while pico lists it before it records its parent",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        let asks = 0;
        daemon.answer("pico/sessions/parent", ({ session }) =>
          Effect.sync(() => (session === c && asks++ > 0 ? b : null)),
        );
        yield* daemon.set.titles([named(a, "Title A"), cache, named(c, null)]);
        const element = yield* show(daemon.layer);
        const seen = yield* labelsSeen(element);
        yield* settled(() => false, 400);
        expect(asks).toBe(2);
        yield* daemon.set.children([{ parent: b, child: c }]);
        yield* daemon.set.titles([named(a, "Title A"), cache, named(c, "Child work")]);
        yield* settled(() => false, 100);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        expect(
          [...seen].filter(
            (label) => label.includes("Child work") || label.includes("New session"),
          ),
        ).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show a session without a title as New session once the answer has held for a moment",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.titles([named(a, "Title A"), named(d, null)]);
        const element = yield* show(daemon.layer);
        yield* settled(() => false, 20);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "New session"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "never show a first message of a session in a workspace whose title comes before its membership",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        daemon.answer("pico/workspaces/of", ({ session }) =>
          Effect.succeed(session === a || session === d ? harbor : null),
        );
        const element = yield* show(daemon.layer);
        const seen = yield* headingsSeen(element);
        yield* settled(() => treeOf(element).length === 1);
        yield* daemon.set.titles([named(a, "Title A"), named(d, "Fresh")]);
        yield* settled(() => false, 100);
        yield* daemon.set.members(harbor.id, [a, d]);
        yield* settled(() => treeOf(element)[0]?.length === 3);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A", "Fresh"]]);
        expect(seen.has(noWorkspace)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leave the group when opened in a workspace, and do not return when that workspace is archived",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 2);
        yield* daemon.set.members(harbor.id, [a, b]);
        yield* settled(() => treeOf(element).length === 1);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A", "Cache notes"]]);
        const seen = yield* headingsSeen(element);
        yield* daemon.set.workspaces([{ ...harbor, archived: true }]);
        yield* settled(() => treeOf(element).length === 0);
        yield* settled(() => false, 60);
        expect(seen.has(noWorkspace)).toBe(false);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are asked again when the open workspaces change, so a membership the window never saw does not keep one",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 2);
        daemon.answer("pico/workspaces/of", () => Effect.succeed(harbor));
        yield* daemon.set.workspaces([]);
        yield* settled(() => treeOf(element).length === 0);
        expect(treeOf(element)).toStrictEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "show from the saved lists while pico is away, including lists saved before this field existed",
    () =>
      Effect.gen(function* () {
        const device = yield* newDevice;
        yield* Effect.gen(function* () {
          const first = yield* harborWithA;
          yield* first.set.titles([named(a, "Title A"), cache]);
          const element = yield* show(first.layer);
          yield* settled(() => treeOf(element).length === 2);
          yield* settled(() => false, 200);
        }).pipe(Effect.provideService(Device, device), Effect.scoped);

        const saved = yield* stored(device);
        const keys = Object.keys(saved).filter((key) => saved[key]?.includes("Cache notes"));
        expect(keys.length).toBeGreaterThan(0);

        const second = yield* daemonDouble.pipe(Effect.provideService(Device, device));
        yield* second.set.quiet(true);
        const element = yield* show(second.layer);
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)).toStrictEqual([
          [noWorkspace, "Cache notes"],
          ["harbor", "Title A"],
        ]);
        expect(second.called).toStrictEqual([]);

        for (const key of keys) {
          const value = saved[key] ?? "";
          yield* device.set(key, value.replace(/,\s*\\?"unplaced\\?":\s*\[[^\]]*\]/u, ""));
        }
        const third = yield* daemonDouble.pipe(Effect.provideService(Device, device));
        yield* third.set.quiet(true);
        const again = yield* show(third.layer);
        yield* settled(() => treeOf(again).length === 1);
        expect(treeOf(again)).toStrictEqual([["harbor", "Title A"]]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are found by title in the search box and offered by @, with No workspace beside them",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element).length === 2);
        const found = yield* Effect.forkScoped(
          Stream.runHead(
            daemon
              .searchStream(sessionsType, "cache")
              .pipe(Stream.filter((answer) => answer.length > 0)),
          ),
        );
        yield* settled(() => false, 40);
        const answer = Option.getOrThrow(yield* Fiber.join(found));
        expect(answer.map(({ id, label, detail }) => ({ id, label, detail }))).toStrictEqual([
          { id: b, label: "Cache notes", detail: noWorkspace },
        ]);
        const offered = yield* daemon.mentioned("cache", {
          session: a,
          workspace: null,
          started: true,
        });
        expect(offered?.map(({ id, label, detail }) => ({ id, label, detail }))).toStrictEqual([
          { id: b, label: "Cache notes", detail: noWorkspace },
        ]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "keep the row of a new session without a workspace until pico has answered for it, and show it once",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        const release = yield* Deferred.make<void>();
        daemon.answer("pico/workspaces/of", () => Effect.as(Deferred.await(release), null));
        yield* daemon.set.titles([named(a, "Title A")]);
        const element = yield* show(daemon.layer);
        yield* daemon.drafts.begin(d, null);
        yield* daemon.drafts.update(d, withMessage("Sending"));
        yield* settled(() => treeOf(element).length === 2);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "hello Sending"]);
        const sizes = new Set<number>();
        const observer = new dom.MutationObserver(() => {
          const group = element.querySelector("nav section");
          if (group?.querySelector("h2")?.textContent === noWorkspace)
            sizes.add(group.querySelectorAll("li").length);
        });
        observer.observe(element as never, { subtree: true, childList: true, characterData: true });
        yield* daemon.drafts.discard(d);
        yield* daemon.set.titles([named(a, "Title A"), named(d, "Cache hello")]);
        yield* settled(() => false, 40);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "hello Sending"]);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => treeOf(element)[0]?.[1] === "Cache hello");
        observer.disconnect();
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "Cache hello"]);
        expect([...sizes]).toStrictEqual([1]);
      }).pipe(Effect.scoped),
  );

  it.effect("are put first, above a draft of no workspace, and the draft stays first", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      const element = yield* show(daemon.layer);
      yield* daemon.drafts.begin(d, null);
      yield* daemon.drafts.update(d, withMessage("Failed"));
      yield* settled(() => treeOf(element)[0]?.length === 3);
      expect(treeOf(element)).toStrictEqual([
        [noWorkspace, "hello Draft", "Cache notes"],
        ["harbor", "Title A"],
      ]);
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
        yield* settled(() => false, 100);
        yield* daemon.set.titles([...titles, named(b, "Another")]);
        yield* settled(() => false, 100);
        yield* daemon.set.titles([...titles, named(b, "Another"), named(c, "More")]);
        yield* settled(() => false, 100);
        const asked = daemon.called.filter(({ name }) => name === "pico/workspaces/of");
        expect(asked.length).toBe(40 + 2);
        expect(most).toBe(16);
        expect(treeOf(element)[0]?.slice(0, 1)).toStrictEqual([noWorkspace]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "are asked about again when their title arrives, as one listed before its parent was recorded leaves",
    () =>
      Effect.gen(function* () {
        const daemon = yield* harborWithA;
        let late = false;
        daemon.answer("pico/sessions/parent", () => Effect.sync(() => (late ? b : null)));
        yield* daemon.set.titles([named(a, "Title A"), cache, named(c, null)]);
        const element = yield* show(daemon.layer);
        yield* settled(() => treeOf(element)[0]?.length === 3);
        expect(new Set(treeOf(element)[0])).toStrictEqual(
          new Set([noWorkspace, "Cache notes", "New session"]),
        );
        late = true;
        yield* daemon.set.titles([named(a, "Title A"), cache, named(c, "Child work")]);
        yield* settled(() => treeOf(element)[0]?.length === 2);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "Cache notes"]);
      }).pipe(Effect.scoped),
  );

  it.effect("do not show a session that joined a workspace while pico was still answering", () =>
    Effect.gen(function* () {
      const daemon = yield* harborWithA;
      const release = yield* Deferred.make<void>();
      daemon.answer("pico/workspaces/of", () => Effect.as(Deferred.await(release), null));
      yield* daemon.set.titles([named(a, "Title A"), cache]);
      const element = yield* show(daemon.layer);
      yield* settled(() => false, 40);
      yield* daemon.set.members(harbor.id, [a, b]);
      yield* settled(() => treeOf(element)[0]?.length === 3);
      const seen = yield* headingsSeen(element);
      yield* Deferred.succeed(release, undefined);
      yield* settled(() => false, 60);
      expect(seen.has(noWorkspace)).toBe(false);
      expect(treeOf(element)).toStrictEqual([["harbor", "Title A", "Cache notes"]]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stay on screen from the saved lists while pico is asked again, and leave when it now answers a workspace",
    () =>
      Effect.gen(function* () {
        const device = yield* newDevice;
        yield* Effect.gen(function* () {
          const first = yield* harborWithA;
          yield* first.set.titles([named(a, "Title A"), cache]);
          const element = yield* show(first.layer);
          yield* settled(() => treeOf(element).length === 2);
          yield* settled(() => false, 200);
        }).pipe(Effect.provideService(Device, device), Effect.scoped);

        const second = yield* harborWithA.pipe(Effect.provideService(Device, device));
        yield* second.set.titles([named(a, "Title A"), cache]);
        const release = yield* Deferred.make<void>();
        second.answer("pico/workspaces/of", ({ session }) =>
          Effect.as(Deferred.await(release), session === b ? harbor : null),
        );
        const element = yield* show(second.layer);
        const states: Array<boolean> = [];
        const observer = new dom.MutationObserver(() => {
          const present = element.querySelector("h2")?.textContent === noWorkspace;
          if (states.at(-1) !== present) states.push(present);
        });
        observer.observe(element as never, { subtree: true, childList: true, characterData: true });
        yield* settled(() => treeOf(element).length >= 1);
        yield* settled(() => false, 40);
        expect(treeOf(element)[0]).toStrictEqual([noWorkspace, "Cache notes"]);
        yield* Deferred.succeed(release, undefined);
        yield* settled(() => treeOf(element).length === 1);
        observer.disconnect();
        expect(states).toStrictEqual([true, false]);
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
    "reach a handler of the groups hook in the group pico/workspaces-ui/unplaced with workspace null, and it may hide them",
    () =>
      Effect.gen(function* () {
        const got: Array<unknown> = [];
        const daemon = yield* Effect.provideService(
          harborWithA,
          Plugins,
          loadedWith(
            plugin(
              "acme/spy-ui",
              extend((all) => {
                got.push(
                  all
                    .find(({ id }) => id === "pico/workspaces-ui/unplaced")
                    ?.sessions.map(({ id, workspace, draft }) => ({ id, workspace, draft })),
                );
                return all.filter(({ id }) => id !== "pico/workspaces-ui/unplaced");
              }),
            ),
          ),
        );
        yield* daemon.set.titles([named(a, "Title A"), cache]);
        const element = yield* show(daemon.layer);
        yield* settled(() => got.some((value) => value !== undefined));
        yield* settled(() => false, 20);
        expect(got.findLast((value) => value !== undefined)).toStrictEqual([
          { id: b, workspace: null, draft: false },
        ]);
        expect(treeOf(element)).toStrictEqual([["harbor", "Title A"]]);
      }).pipe(Effect.scoped),
  );
});
