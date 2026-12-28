// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as AsyncResult from "effect/reactivity/AsyncResult";
import * as Stream from "effect/Stream";
import type { Element as DomElement, Window } from "happy-dom";
import type { FolderDialog } from "@usepico/ui/client";
import { Archived, archivedIds } from "./ui/archived.ts";
import {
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
  workspace,
} from "../test/tree.ts";

const dom = globalThis as unknown as Window;

const s0 = sessionId(0);
const s1 = sessionId(1);
const s2 = sessionId(2);
const s3 = sessionId(3);
const demo = workspace(1, "demo");
const idle = { running: false, needsUser: false };
const archived = (session: string) => ({ _tag: "Archived", session, seq: 1 });

type Double = Effect.Success<typeof daemonDouble>;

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

const status = (element: DomElement) => element.querySelector('[role="status"]')?.textContent;
const alert = (element: DomElement) =>
  element.querySelector('nav > div > [role="alert"]')?.textContent;
const rowOf = (n: number) => `[id="Session:${sessionId(n)}"]`;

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

const offline = { _tag: "Offline", reason: "not connected to pico/server yet" } as const;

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
        pick(element, "Open to the side");
        yield* settled(() => daemon.opened.length > 0);
        expect(daemon.opened).toStrictEqual([beside(s0)]);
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

  it.effect(
    "sends the tree the archived sessions once for each change of them, not for a run's start or end",
    () =>
      Effect.gen(function* () {
        const daemon = yield* daemonDouble;
        yield* daemon.set.states([
          { session: s0, ...idle, archived: true },
          { session: s1, ...idle, archived: true },
        ]);
        const seen: Array<ReadonlyArray<string>> = [];
        yield* Archived.changes({}).pipe(
          Stream.runForEach((result) =>
            Effect.sync(() => {
              const ids = AsyncResult.getOrElse(result, () => null);
              if (ids !== null) seen.push(ids);
            }),
          ),
          Effect.provide(Layer.provideMerge(archivedIds, daemon.services)),
          Effect.forkScoped,
        );
        yield* settled(() => seen.length > 0);
        yield* daemon.set.states([
          { session: s0, running: true, needsUser: false, archived: true },
          { session: s1, ...idle, archived: true },
        ]);
        yield* daemon.set.states([
          { session: s1, ...idle, archived: true },
          { session: s0, ...idle, archived: true },
        ]);
        yield* settled(() => false, 50);
        expect(seen).toStrictEqual([[s0, s1]]);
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
      expect(rightClick(element, `[id="Draft:${s3}"]`)).toBe("taken");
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
          keyOn(element, '[role="menu"]', { key: "Escape" });
          yield* settled(() => !isOpen(element));
          yield* settled(() => dom.document.activeElement === element.querySelector(row));
          expect(dom.document.activeElement).toBe(element.querySelector(row));
        }
      }).pipe(Effect.scoped),
  );
});

const emptied = { ...workspace(2, "empty"), projects: [] as ReadonlyArray<string> };

const withWorkspaces = (dialog: FolderDialog | null = null) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDoubleWith(dialog);
    let all: ReadonlyArray<typeof demo> = [demo, emptied];
    yield* daemon.set.workspaces(all);
    yield* daemon.set.members(demo.id, [s0, s1]);
    yield* daemon.set.titles([titled(s0), titled(s1)]);
    daemon.answer("pico/workspaces/patch", (input) =>
      Effect.gen(function* () {
        const at = all.findIndex(({ id }) => id === input["id"]);
        if (at < 0) return { _tag: "WorkspaceNotFound" };
        all = all.map((each, nth) => (nth === at ? ({ ...each, ...input } as typeof demo) : each));
        yield* daemon.set.workspaces(all);
        return { _tag: "Patched" };
      }),
    );
    const element = yield* show(daemon.layer);
    yield* settled(() => treeOf(element).length === 2);
    return { daemon, element };
  });

const headings = (element: DomElement) => treeOf(element).map(([name]) => name);
const patches = (daemon: Double) =>
  daemon.called.filter(({ name }) => name === "pico/workspaces/patch").map(({ input }) => input);
const dialogOf = (element: DomElement) => element.querySelector('[role="dialog"]');
const problems = (element: DomElement) =>
  [...(dialogOf(element)?.querySelectorAll('[role="alert"]') ?? [])].map(
    (each) => each.textContent,
  );
const fields = (element: DomElement) =>
  [...(dialogOf(element)?.querySelectorAll("input") ?? [])] as unknown as Array<HTMLInputElement>;
const type = (element: DomElement, at: number, text: string) => {
  const input = fields(element)[at];
  if (input === undefined) throw new Error(`no field ${at}`);
  input.value = text;
  input.dispatchEvent(new dom.InputEvent("input", { bubbles: true }) as never);
};
const save = (element: DomElement) =>
  dialogOf(element)
    ?.querySelector("form")
    ?.dispatchEvent(new dom.Event("submit", { bubbles: true, cancelable: true }));
const workspaceMenu = (element: DomElement, who: { readonly id: string }) =>
  Effect.gen(function* () {
    rightClick(element, `[id="Workspace:${who.id}"]`);
    yield* settled(() => menuLabels(element).length > 0);
  });

describe("the menu of a workspace heading", () => {
  it.effect("offers Rename, Change folder… and Archive", () =>
    Effect.gen(function* () {
      const { element } = yield* withWorkspaces();
      expect(rightClick(element, `[id="Workspace:${demo.id}"]`)).toBe("taken");
      yield* settled(() => menuLabels(element).length > 0);
      expect(menuLabels(element)).toStrictEqual(["Rename", "Change folder…", "Archive"]);
    }).pipe(Effect.scoped),
  );

  it.effect("renames the workspace in the tree, and refuses an empty name in the form", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withWorkspaces();
      yield* workspaceMenu(element, demo);
      pick(element, "Rename");
      yield* settled(() => dialogOf(element) !== null);
      expect(dialogOf(element)?.querySelector("h2")?.textContent).toBe("Rename workspace");
      expect(fields(element).map((field) => field.value)).toStrictEqual(["demo"]);

      type(element, 0, "  ");
      save(element);
      yield* settled(() => problems(element).length > 0);
      expect(problems(element)).toStrictEqual(["Enter a name."]);
      expect(patches(daemon)).toStrictEqual([]);

      type(element, 0, "relay");
      save(element);
      yield* settled(() => headings(element)[0] === "relay");
      expect(patches(daemon)).toStrictEqual([{ id: demo.id, name: "relay" }]);
      yield* settled(() => dialogOf(element) === null);
      expect(headings(element)).toStrictEqual(["relay", "empty"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "changes the folder to a full path, refuses a path that is not, gives a workspace without a folder one, and takes a folder out when its field is emptied",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withWorkspaces();
        yield* workspaceMenu(element, demo);
        pick(element, "Change folder…");
        yield* settled(() => dialogOf(element) !== null);
        expect(dialogOf(element)?.querySelector("h2")?.textContent).toBe("Change folder");
        expect(fields(element).map((field) => field.value)).toStrictEqual(["/tmp/demo"]);
        type(element, 0, "relay");
        save(element);
        yield* settled(() => problems(element).length > 0);
        expect(problems(element)).toStrictEqual(["Enter the full path, such as /Users/me/app."]);
        expect(patches(daemon)).toStrictEqual([]);
        type(element, 0, "/Users/me/relay");
        save(element);
        yield* settled(() => patches(daemon).length > 0);
        expect(patches(daemon)).toStrictEqual([{ id: demo.id, projects: ["/Users/me/relay"] }]);
        yield* settled(() => dialogOf(element) === null);

        yield* workspaceMenu(element, emptied);
        pick(element, "Change folder…");
        yield* settled(() => dialogOf(element) !== null);
        expect(fields(element).map((field) => field.value)).toStrictEqual([""]);
        type(element, 0, "/Users/me/shop");
        save(element);
        yield* settled(() => patches(daemon).length === 2);
        expect(patches(daemon)[1]).toStrictEqual({ id: emptied.id, projects: ["/Users/me/shop"] });
        yield* settled(() => dialogOf(element) === null);

        yield* workspaceMenu(element, demo);
        pick(element, "Change folder…");
        yield* settled(() => dialogOf(element) !== null);
        type(element, 0, "");
        save(element);
        yield* settled(() => patches(daemon).length === 3);
        expect(patches(daemon)[2]).toStrictEqual({ id: demo.id, projects: [] });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "has one field and one Choose folder… for each folder, and fills a field from the system's dialog",
    () =>
      Effect.gen(function* () {
        const chosen = ["/Users/me/chosen"];
        const { daemon, element } = yield* withWorkspaces({
          choose: Effect.sync(() => chosen.shift() ?? null),
        });
        const two = { ...demo, projects: ["/Users/me/a", "/Users/me/b"] };
        yield* daemon.set.workspaces([two, emptied]);
        yield* settled(() => headings(element)[0] === "demo");
        yield* workspaceMenu(element, demo);
        pick(element, "Change folder…");
        yield* settled(() => dialogOf(element) !== null);
        expect(fields(element).map((field) => field.value)).toStrictEqual([
          "/Users/me/a",
          "/Users/me/b",
        ]);
        const choose = () =>
          [...(dialogOf(element)?.querySelectorAll("button") ?? [])].filter(
            (button) => button.textContent === "Choose folder…",
          );
        expect(choose()).toHaveLength(2);
        (choose()[1] as unknown as { click: () => void }).click();
        yield* settled(() => fields(element)[1]?.value === "/Users/me/chosen");
        type(element, 0, "");
        save(element);
        yield* settled(() => patches(daemon).length > 0);
        expect(patches(daemon)).toStrictEqual([{ id: demo.id, projects: ["/Users/me/chosen"] }]);
      }).pipe(Effect.scoped),
  );

  it.effect("keeps the form open and says why when pico does not take the change", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withWorkspaces();
      daemon.answer("pico/workspaces/patch", () => Effect.fail(offline));
      yield* workspaceMenu(element, demo);
      pick(element, "Rename");
      yield* settled(() => dialogOf(element) !== null);
      type(element, 0, "relay");
      save(element);
      yield* settled(() => problems(element).length > 0);
      expect(problems(element)).toStrictEqual([
        "demo could not be changed: pico is not reachable. Try again once it is running.",
      ]);
      expect(headings(element)).toStrictEqual(["demo", "empty"]);
    }).pipe(Effect.scoped),
  );

  it.effect(
    "archives the workspace without asking, which takes its group out of the tree, and Undo brings the group and its sessions back",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withWorkspaces();
        yield* workspaceMenu(element, demo);
        pick(element, "Archive");
        yield* settled(() => headings(element).length === 1);
        expect(headings(element)).toStrictEqual(["empty"]);
        expect(patches(daemon)).toStrictEqual([{ id: demo.id, archived: true }]);
        expect(status(element)).toBe("Archived demo");
        expect(element.querySelector('[role="alertdialog"]')).toBeNull();

        click(element, "nav > div > button");
        yield* settled(() => headings(element).length === 2);
        expect(treeOf(element)).toStrictEqual([["demo", "Title 0", "Title 1"], ["empty"]]);
        expect(patches(daemon)[1]).toStrictEqual({ id: demo.id, archived: false });
      }).pipe(Effect.scoped),
  );

  it.effect(
    "leaves the tree as it was and says so when the archive fails, or the workspace is gone",
    () =>
      Effect.gen(function* () {
        const { daemon, element } = yield* withWorkspaces();
        daemon.answer("pico/workspaces/patch", () => Effect.fail(offline));
        yield* workspaceMenu(element, demo);
        pick(element, "Archive");
        yield* settled(() => alert(element) !== undefined);
        expect(alert(element)).toBe("Could not archive demo: pico is not reachable");
        expect(headings(element)).toStrictEqual(["demo", "empty"]);

        daemon.answer("pico/workspaces/patch", () => Effect.succeed({ _tag: "WorkspaceNotFound" }));
        yield* workspaceMenu(element, demo);
        pick(element, "Archive");
        yield* settled(() => alert(element)?.includes("no longer exists") === true);
        expect(alert(element)).toBe("Could not archive demo: the workspace no longer exists");
      }).pipe(Effect.scoped),
  );
});
