// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as KeyValueStore from "effect/persistence/KeyValueStore";
import * as QueryPersistence from "effect/ui/QueryPersistence";
import type { Element as DomElement, Window } from "happy-dom";
import type { FolderDialog } from "@usepico/ui/client";
import {
  Both,
  click,
  daemonDouble,
  daemonDoubleWith,
  menuLabels,
  pick,
  rightClick,
  sessionId,
  settled,
  show,
  titled,
  treeOf,
} from "../test/tree.ts";
import {
  alert,
  demo,
  dropped,
  type Double,
  offline,
  rowOf,
  s0,
  s1,
  status,
} from "../test/menus.ts";

const dom = globalThis as unknown as Window;

const s2 = sessionId(2);
const s3 = sessionId(3);
const idle = { running: false, needsUser: false };
const archived = (session: string) => ({ _tag: "Archived", session, seq: 1 });

// pico/loop/archive as pico answers it: the session's state says archived from then on.
const archiving = (
  daemon: Double,
  states: Array<{ session: string; running: boolean; needsUser: boolean; archived?: boolean }>,
) => {
  daemon.answer("pico/loop/archive", (input) =>
    Effect.gen(function* () {
      for (const row of states)
        if (row.session === input["session"]) row.archived = input["archived"] === true;
      yield* daemon.set.states(states as never);
      return archived(String(input["session"]));
    }),
  );
};

const withSessions = (dialog: FolderDialog | null = null) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDoubleWith(dialog);
    yield* daemon.set.workspaces([demo]);
    yield* daemon.set.members(demo.id, [s0, s1]);
    yield* daemon.set.titles([titled(s0), titled(s1)]);
    const states = [
      { session: s0, ...idle },
      { session: s1, ...idle },
    ];
    yield* daemon.set.states(states);
    archiving(daemon, states);
    const element = yield* show(daemon.layer);
    yield* settled(() => treeOf(element).length > 0 && treeOf(element)[0]?.length === 3);
    return { daemon, element, states };
  });

const beside = (session: string) => ({
  feature: "pico/conversation-ui/conversation",
  props: { session },
  where: "beside",
});

const clipboardOf = (write: (text: string) => Promise<void>) =>
  Effect.acquireRelease(
    Effect.sync(() =>
      Object.defineProperty(navigator, "clipboard", {
        value: { writeText: write },
        configurable: true,
      }),
    ),
    () => Effect.sync(() => Reflect.deleteProperty(navigator, "clipboard")),
  );

const rows = (element: DomElement) =>
  [...element.querySelectorAll("nav li > div > button")].map((row) => row.textContent);

describe("the menu of a session row", () => {
  it.effect(
    "offers Open to the side, Copy ID and Archive at a right click, and opens beside, as Command+click does",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions();
        expect(rightClick(element, rowOf(0))).toBe("taken");
        yield* settled(() => menuLabels(element).length > 0);
        expect(menuLabels(element)).toStrictEqual(["Open to the side", "Copy ID", "Archive"]);
        expect(
          [...element.querySelectorAll('[role="menuitem"]')].map(
            (item) => item.querySelectorAll('svg[aria-hidden="true"] > use').length > 0,
          ),
        ).toStrictEqual([true, true, true]);
        pick(element, "Open to the side");
        yield* settled(() => daemon.opened.length > 0);
        expect(daemon.opened).toStrictEqual([beside(s0)]);
      }).pipe(Effect.scoped),
  );

  it.effect("ignores the click that some browsers send once a long press has opened the menu", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions();
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      click(element, `${rowOf(0)} > button`);
      yield* settled(() => daemon.opened.length > 0, 20);
      expect(daemon.opened).toStrictEqual([]);
      expect(isOpen(element)).toBe(true);
      pick(element, "Open to the side");
      yield* settled(() => daemon.opened.length > 0);
      expect(daemon.opened).toStrictEqual([beside(s0)]);
    }).pipe(Effect.scoped),
  );

  it.effect("keeps the ids of its rows apart from those of another tree in the page", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDoubleWith(null);
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1]);
      yield* daemon.set.titles([titled(s0), titled(s1)]);
      const element = yield* show(daemon.layer, Both);
      yield* settled(() => element.querySelectorAll("li").length === 4);
      const ids = [...element.querySelectorAll("[id]")]
        .map((each) => each.id)
        .filter((id) => id.includes("-Session-"));
      expect(ids).toHaveLength(4);
      expect(new Set(ids).size).toBe(4);
      const [sidebar, tab] = [...element.querySelectorAll("nav")];
      rightClick(tab as DomElement, rowOf(1));
      yield* settled(() => menuLabels(tab as DomElement).length > 0);
      expect(menuLabels(sidebar as DomElement)).toStrictEqual([]);
      pick(tab as DomElement, "Open to the side");
      yield* settled(() => daemon.opened.length > 0);
      expect(daemon.opened).toStrictEqual([beside(s1)]);
    }).pipe(Effect.scoped),
  );

  it.effect("copies the id of the session and says so, or says why it could not", () =>
    Effect.gen(function* () {
      const copied: Array<string> = [];
      yield* clipboardOf((text) => (copied.push(text), Promise.resolve()));
      const { element } = yield* withSessions();
      rightClick(element, rowOf(1));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Copy ID");
      yield* settled(() => status(element) !== undefined && status(element) !== "");
      expect(copied).toStrictEqual([s1]);
      expect(status(element)).toBe("Copied the session ID");

      yield* clipboardOf(() => Promise.reject(new Error("the clipboard is not allowed")));
      rightClick(element, rowOf(1));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Copy ID");
      yield* settled(() => alert(element) !== undefined);
      expect(alert(element)).toBe("Could not copy the session ID: the clipboard is not allowed");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "archives an idle session at once, which leaves the tree with Archived and Undo below it, and Undo brings the row back to its place",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions();
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => rows(element).length === 1);
        expect(rows(element)).toStrictEqual(["Title 1"]);
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([
          { name: "pico/loop/archive", input: { session: s0, archived: true } },
        ]);
        expect(status(element)).toBe("Archived Title 0");
        expect(element.querySelector("nav > div > button")?.textContent).toBe("Undo");
        expect(dom.document.activeElement?.textContent).toBe("Undo");

        click(element, "nav > div > button");
        yield* settled(() => rows(element).length === 2);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
        expect(daemon.called.at(-1)).toStrictEqual({
          name: "pico/loop/archive",
          input: { session: s0, archived: false },
        });
        expect(status(element)).toBe("");
      }).pipe(Effect.scoped),
  );

  const archiveWhileFocused = (focusOn: (element: DomElement) => { focus: () => void }) =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* withSessions();
      const answered = yield* Deferred.make<void>();
      daemon.answer("pico/loop/archive", (input) =>
        Effect.gen(function* () {
          yield* Deferred.await(answered);
          Object.assign(states[0] ?? {}, { archived: true });
          yield* daemon.set.states(states as never);
          return archived(String(input["session"]));
        }),
      );
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Archive");
      const target = focusOn(element);
      target.focus();
      yield* Deferred.succeed(answered, undefined);
      yield* settled(() => status(element) === "Archived Title 0");
      return target;
    });

  it.effect("leaves the focus in a field the user moved to while the archive was on its way", () =>
    Effect.gen(function* () {
      const field = dom.document.createElement("textarea");
      dom.document.body.append(field);
      yield* Effect.addFinalizer(() => Effect.sync(() => field.remove()));
      yield* archiveWhileFocused(() => field as unknown as { focus: () => void });
      expect(dom.document.activeElement).toBe(field);
    }).pipe(Effect.scoped),
  );

  it.effect("takes the focus for Undo when it is on a row of the tree as the archive answers", () =>
    Effect.gen(function* () {
      yield* archiveWhileFocused(
        (element) =>
          element.querySelector(`${rowOf(1)} > button`) as unknown as { focus: () => void },
      );
      yield* settled(() => dom.document.activeElement?.textContent === "Undo");
      expect(dom.document.activeElement?.textContent).toBe("Undo");
    }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the tree as it was and says so when the archive fails, or the session is gone",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions();
        daemon.answer("pico/loop/archive", () => Effect.fail(offline));
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => alert(element) !== undefined);
        expect(alert(element)).toBe("Could not archive Title 0: pico is not reachable");
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);

        daemon.answer("pico/loop/archive", () => Effect.succeed({ _tag: "NoSession" }));
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => alert(element)?.includes("no longer exists") === true);
        expect(alert(element)).toBe("Could not archive Title 0: the session no longer exists");
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps a way to try an Undo again when it fails", () =>
    Effect.gen(function* () {
      const { daemon, element, states } = yield* withSessions();
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Archive");
      yield* settled(() => status(element) === "Archived Title 0");
      daemon.answer("pico/loop/archive", () => Effect.fail(offline));
      yield* settled(() => rows(element).length === 1);
      click(element, "nav > div > button");
      yield* settled(() => alert(element) !== undefined);
      expect(alert(element)).toBe("Could not undo archiving Title 0: pico is not reachable");
      expect(rows(element)).toStrictEqual(["Title 1"]);
      expect(element.querySelector("nav > div > button")?.textContent).toBe("Try again");

      archiving(daemon, states);
      click(element, "nav > div > button");
      yield* settled(() => rows(element).length === 2);
      expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "asks before it archives a session that runs, or has a child that runs, judging by the states at the press, and Cancel leaves it where it is",
    () =>
      Effect.gen(function* () {
        const { daemon, element, states } = yield* withSessions();
        yield* daemon.set.children([{ parent: s0, child: s2 }]);
        states.push({ session: s2, running: true, needsUser: false });
        yield* daemon.set.states(states);
        const archive = () =>
          Effect.gen(function* () {
            rightClick(element, rowOf(0));
            yield* settled(() => menuLabels(element).length > 0);
            pick(element, "Archive");
          });
        yield* archive();
        yield* settled(() => element.querySelector('[role="alertdialog"]') !== null);
        const dialog = () => element.querySelector('[role="alertdialog"]');
        expect(dialog()?.querySelector("h2")?.textContent).toBe("Archive this session?");
        expect(dialog()?.querySelector("p")?.textContent).toContain("Undo does not start it again");
        expect(
          [...(dialog()?.querySelectorAll("button") ?? [])].map((b) => b.textContent),
        ).toStrictEqual(["Cancel", "Archive and stop"]);
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([]);

        click(element, '[role="alertdialog"] button');
        yield* settled(() => dialog() === null);
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([]);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);

        yield* archive();
        yield* settled(() => dialog() !== null);
        click(element, '[role="alertdialog"] button:last-of-type');
        yield* settled(() => rows(element).length === 1);
        expect(rows(element)).toStrictEqual(["Title 1"]);
        expect(status(element)).toBe("Archived Title 0");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "says that pico did not answer when it does not tell within 3 seconds whether the session runs",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions();
        yield* daemon.set.holdStates(true);
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => alert(element) !== undefined);
        expect(alert(element)).toBe("Could not archive Title 0: pico did not answer");
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([]);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "archives nothing and says why when pico does not tell whether a child runs, and asks no question about a pico without children",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withSessions();
        const archive = () =>
          Effect.gen(function* () {
            rightClick(element, rowOf(0));
            yield* settled(() => menuLabels(element).length > 0);
            pick(element, "Archive");
          });
        yield* daemon.set.childrenFailure({ _tag: "Failed", message: "the children are gone" });
        yield* archive();
        yield* settled(() => alert(element) !== undefined);
        expect(alert(element)).toBe("Could not archive Title 0: the children are gone");
        expect(daemon.called.filter(({ name }) => name === "pico/loop/archive")).toStrictEqual([]);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);

        yield* daemon.set.childrenFailure({
          _tag: "Failed",
          message: "no such action",
          invalid: true,
        });
        yield* archive();
        yield* settled(() => rows(element).length === 1);
        expect(status(element)).toBe("Archived Title 0");
      }).pipe(Effect.scoped),
  );

  it.effect(
    "offers Undo when the connection drops after pico archived a session or a workspace, and Try again when that Undo gets no answer",
    () =>
      Effect.gen(function* () {
        const { daemon, element, states } = yield* withSessions();
        daemon.answer("pico/loop/archive", (input) =>
          Effect.gen(function* () {
            for (const row of states)
              if (row.session === input["session"])
                Object.assign(row, { archived: input["archived"] === true });
            yield* daemon.set.states(states as never);
            return yield* Effect.fail(dropped);
          }),
        );
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => rows(element).length === 1);
        expect(alert(element)).toBe(
          "pico did not answer, so Title 0 may still have been archived.",
        );
        expect(element.querySelector("nav > div > button")?.textContent).toBe("Undo");

        click(element, "nav > div > button");
        yield* settled(() => rows(element).length === 2);
        expect(daemon.called.at(-1)).toStrictEqual({
          name: "pico/loop/archive",
          input: { session: s0, archived: false },
        });
        expect(alert(element)).toBe("pico did not answer, so Title 0 may be back already.");
        expect(element.querySelector("nav > div > button")?.textContent).toBe("Try again");
      }).pipe(Effect.scoped),
  );

  it.effect("takes the notice away at the next click in the tree", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions();
      rightClick(element, rowOf(0));
      yield* settled(() => menuLabels(element).length > 0);
      pick(element, "Archive");
      yield* settled(() => status(element) === "Archived Title 0");
      click(element, `${rowOf(1)} > button`);
      yield* settled(() => status(element) === "");
      expect(status(element)).toBe("");
      expect(daemon.opened).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "archives without asking once the run has ended, though the row still says Running",
    () =>
      Effect.gen(function* () {
        const { daemon, element, states } = yield* withSessions();
        states[0] = { session: s0, running: false, needsUser: false };
        yield* daemon.set.states(states);
        rightClick(element, rowOf(0));
        yield* settled(() => menuLabels(element).length > 0);
        pick(element, "Archive");
        yield* settled(() => rows(element).length === 1);
        expect(element.querySelector('[role="alertdialog"]')).toBeNull();
      }).pipe(Effect.scoped),
  );

  it.effect("never shows an archived session, and lists the sessions while pico/loop is off", () =>
    Effect.gen(function* () {
      const daemon = yield* daemonDouble;
      yield* daemon.set.workspaces([demo]);
      yield* daemon.set.members(demo.id, [s0, s1, s2]);
      yield* daemon.set.titles([titled(s0), titled(s1), titled(s2)]);
      yield* daemon.set.states([
        { session: s0, ...idle, archived: true },
        { session: s1, ...idle },
      ]);
      const element = yield* show(daemon.layer);
      yield* settled(() => rows(element).length === 2);
      expect(rows(element)).toStrictEqual(["Title 1", "Title 2"]);
      yield* daemon.set.states([
        { session: s0, ...idle, archived: true },
        { session: s1, ...idle, archived: true },
      ]);
      yield* settled(() => rows(element).length === 1);
      expect(rows(element)).toStrictEqual(["Title 2"]);

      yield* daemon.set.statesFailure({ _tag: "Failed", message: "no such action", invalid: true });
      yield* settled(() => rows(element).length === 3);
      expect(rows(element)).toStrictEqual(["Title 0", "Title 1", "Title 2"]);
    }).pipe(Effect.scoped),
  );
});

describe("the sessions that pico/loop says are archived", () => {
  const archivedOne = Effect.gen(function* () {
    const daemon = yield* daemonDouble;
    yield* daemon.set.workspaces([demo]);
    yield* daemon.set.members(demo.id, [s0, s1]);
    yield* daemon.set.titles([titled(s0), titled(s1)]);
    yield* daemon.set.states([
      { session: s0, ...idle, archived: true },
      { session: s1, ...idle },
    ]);
    return daemon;
  });

  it.effect("are not drawn while pico/loop has not told them apart yet", () =>
    Effect.gen(function* () {
      const daemon = yield* archivedOne;
      yield* daemon.set.holdStates(true);
      const element = yield* show(daemon.layer);
      yield* settled(() => rows(element).length > 0, 50);
      expect(rows(element)).toStrictEqual([]);
      expect(element.querySelector("nav")?.textContent).toBe("Loading…");
      yield* daemon.set.holdStates(false);
      yield* settled(() => rows(element).length > 0);
      expect(rows(element)).toStrictEqual(["Title 1"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "stay out of the tree at the next start while pico has not answered, as the device kept them",
    () =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const first = yield* archivedOne;
          const before = yield* show(first.layer);
          yield* settled(() => rows(before).length > 0);
          expect(rows(before)).toStrictEqual(["Title 1"]);
        }).pipe(Effect.scoped);

        const second = yield* archivedOne;
        yield* second.set.quiet(true);
        const after = yield* show(second.layer);
        yield* settled(() => rows(after).length > 0);
        expect(rows(after)).toStrictEqual(["Title 1"]);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.provide(
            QueryPersistence.layerKvs({ prefix: "device", maxAge: "1 day" }),
            KeyValueStore.layerMemory,
          ),
        ),
      ),
  );

  const broken = { _tag: "Failed", message: "boom" } as const;

  it.effect(
    "stay out of the tree when pico/loop fails in a way that does not say it is off, as the device kept them",
    () =>
      Effect.gen(function* () {
        yield* Effect.gen(function* () {
          const first = yield* archivedOne;
          const before = yield* show(first.layer);
          yield* settled(() => rows(before).length > 0);
        }).pipe(Effect.scoped);

        const second = yield* archivedOne;
        yield* second.set.statesFailure(broken);
        const after = yield* show(second.layer);
        yield* settled(() => rows(after).length > 0);
        yield* second.set.sessions([s1, s0]);
        yield* settled(() => rows(after).length > 1, 50);
        expect(rows(after)).toStrictEqual(["Title 1"]);
      }).pipe(
        Effect.scoped,
        Effect.provide(
          Layer.provide(
            QueryPersistence.layerKvs({ prefix: "device", maxAge: "1 day" }),
            KeyValueStore.layerMemory,
          ),
        ),
      ),
  );

  it.effect(
    "list every session, not Loading, when pico/loop fails and no archived id is known",
    () =>
      Effect.gen(function* () {
        const daemon = yield* archivedOne;
        yield* daemon.set.statesFailure(broken);
        const element = yield* show(daemon.layer);
        yield* settled(() => rows(element).length > 0);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "ask again at each new list of sessions however often pico/loop failed, and show an unarchived session again",
    () =>
      Effect.gen(function* () {
        const daemon = yield* archivedOne;
        const element = yield* show(daemon.layer);
        yield* settled(() => rows(element).length > 0);
        expect(rows(element)).toStrictEqual(["Title 1"]);
        yield* daemon.set.statesFailure(broken);
        yield* daemon.set.sessions([s0, s1, s2]);
        yield* settled(() => rows(element).length > 1, 50);
        expect(rows(element)).toStrictEqual(["Title 1"]);
        yield* daemon.set.states([
          { session: s0, ...idle },
          { session: s1, ...idle },
        ]);
        yield* daemon.set.statesFailure(null);
        yield* daemon.set.sessions([s1, s0]);
        yield* settled(() => rows(element).length > 1);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
      }).pipe(Effect.scoped),
  );

  it.effect(
    "hide a session archived after pico/loop came back on, at the next list of sessions",
    () =>
      Effect.gen(function* () {
        const daemon = yield* archivedOne;
        yield* daemon.set.statesFailure({
          _tag: "Failed",
          message: "no such action",
          invalid: true,
        });
        const element = yield* show(daemon.layer);
        yield* settled(() => rows(element).length > 1);
        expect(rows(element)).toStrictEqual(["Title 0", "Title 1"]);
        yield* daemon.set.statesFailure(null);
        yield* daemon.set.sessions([s1, s0]);
        yield* settled(() => rows(element).length === 1);
        expect(rows(element)).toStrictEqual(["Title 1"]);
      }).pipe(Effect.scoped),
  );
});

describe("the menu of a draft row", () => {
  it.effect("offers only Open to the side, and the button that discards it stays", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withSessions();
      yield* daemon.drafts.begin(s3, demo.id);
      yield* daemon.drafts.update(s3, (draft) => ({ ...draft, text: "hello" }));
      yield* settled(() => rows(element).length === 3);
      expect(rightClick(element, `[id$="-Draft-${s3}"]`)).toBe("taken");
      yield* settled(() => menuLabels(element).length > 0);
      expect(menuLabels(element)).toStrictEqual(["Open to the side"]);
      expect(element.querySelector('button[aria-label^="Discard draft"]')).not.toBeNull();
    }).pipe(Effect.scoped),
  );
});

const keyOn = (
  element: DomElement,
  selector: string,
  init: { readonly key: string; readonly shiftKey?: boolean },
) =>
  element
    .querySelector(selector)
    ?.dispatchEvent(
      new dom.KeyboardEvent("keydown", { bubbles: true, cancelable: true, ...init }) as never,
    );

const isOpen = (element: DomElement) => element.querySelector('[role="menu"][data-open]') !== null;

describe("a menu", () => {
  it.effect(
    "opens at the Menu key and at Shift+F10 on a focused row, takes Escape, and gives the focus back to the row",
    () =>
      Effect.gen(function* () {
        const { element } = yield* withSessions();
        const row = `${rowOf(1)} > button`;
        for (const init of [{ key: "ContextMenu" }, { key: "F10", shiftKey: true }]) {
          (element.querySelector(row) as unknown as { focus: () => void }).focus();
          keyOn(element, row, init);
          yield* settled(() => isOpen(element));
          expect(menuLabels(element)).toStrictEqual(["Open to the side", "Copy ID", "Archive"]);
          keyOn(element, 'nav > div [role="menu"]', { key: "Escape" });
          yield* settled(() => !isOpen(element));
          yield* settled(() => dom.document.activeElement === element.querySelector(row));
          expect(dom.document.activeElement).toBe(element.querySelector(row));
        }
      }).pipe(Effect.scoped),
  );
});
