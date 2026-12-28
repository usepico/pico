// @vitest-environment happy-dom
import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import type { Element as DomElement, HTMLInputElement, Window } from "happy-dom";
import type { FolderDialog } from "@usepico/ui/client";
import {
  click,
  daemonDoubleWith,
  menuLabels,
  pick,
  rightClick,
  settled,
  show,
  titled,
  treeOf,
  workspace,
} from "../test/tree.ts";
import {
  alert,
  demo,
  dropped,
  type Double,
  headingOf,
  offline,
  s0,
  s1,
  status,
} from "../test/menus.ts";

const dom = globalThis as unknown as Window;

const emptied = { ...workspace(2, "empty"), projects: [] as ReadonlyArray<string> };

const withWorkspaces = (dialog: FolderDialog | null = null) =>
  Effect.gen(function* () {
    const daemon = yield* daemonDoubleWith(dialog);
    let all: ReadonlyArray<typeof demo> = [demo, emptied];
    yield* daemon.set.workspaces(all);
    yield* daemon.set.members(demo.id, [s0, s1]);
    yield* daemon.set.titles([titled(s0), titled(s1)]);
    const patch = (input: Record<string, unknown>) =>
      Effect.gen(function* () {
        const at = all.findIndex(({ id }) => id === input["id"]);
        if (at < 0) return { _tag: "WorkspaceNotFound" };
        all = all.map((each, nth) => (nth === at ? ({ ...each, ...input } as typeof demo) : each));
        yield* daemon.set.workspaces(all);
        return { _tag: "Patched" };
      });
    daemon.answer("pico/workspaces/patch", patch);
    const element = yield* show(daemon.layer);
    yield* settled(() => treeOf(element).length === 2);
    return { daemon, element, patch };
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
    rightClick(element, headingOf(who.id));
    yield* settled(() => menuLabels(element).length > 0);
  });

describe("the menu of a workspace heading", () => {
  it.effect("offers Rename, Change folder… and Archive", () =>
    Effect.gen(function* () {
      const { element } = yield* withWorkspaces();
      expect(rightClick(element, headingOf(demo.id))).toBe("taken");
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

  it.effect("offers Undo when the connection drops after pico archived the workspace", () =>
    Effect.gen(function* () {
      const { daemon, element, patch } = yield* withWorkspaces();
      daemon.answer("pico/workspaces/patch", (input) =>
        Effect.andThen(patch(input), Effect.fail(dropped)),
      );
      yield* workspaceMenu(element, demo);
      pick(element, "Archive");
      yield* settled(() => headings(element).length === 1);
      expect(alert(element)).toBe("pico did not answer, so demo may still have been archived.");
      expect(element.querySelector("nav > div > button")?.textContent).toBe("Undo");
      daemon.answer("pico/workspaces/patch", patch);
      click(element, "nav > div > button");
      yield* settled(() => headings(element).length === 2);
      expect(patches(daemon).at(-1)).toStrictEqual({ id: demo.id, archived: false });
    }).pipe(Effect.scoped),
  );

  it.effect("says that the change may have been saved when pico does not answer the form", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withWorkspaces();
      daemon.answer("pico/workspaces/patch", () => Effect.fail(dropped));
      yield* workspaceMenu(element, demo);
      pick(element, "Rename");
      yield* settled(() => dialogOf(element) !== null);
      type(element, 0, "relay");
      save(element);
      yield* settled(() => problems(element).length > 0);
      expect(problems(element)).toStrictEqual([
        "pico did not answer, so demo may still have been changed.",
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends a folder nobody touched as it is, spaces and all", () =>
    Effect.gen(function* () {
      const { daemon, element } = yield* withWorkspaces();
      const padded = { ...demo, projects: ["/tmp/demo ", "/tmp/other"] };
      yield* daemon.set.workspaces([padded, emptied]);
      yield* settled(() => headings(element)[0] === "demo");
      yield* workspaceMenu(element, demo);
      pick(element, "Change folder…");
      yield* settled(() => dialogOf(element) !== null);
      type(element, 1, "/tmp/second");
      save(element);
      yield* settled(() => patches(daemon).length > 0);
      expect(patches(daemon)).toStrictEqual([
        { id: demo.id, projects: ["/tmp/demo ", "/tmp/second"] },
      ]);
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
