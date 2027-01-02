import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as FileSystem from "effect/FileSystem";
import { BuiltApp, type Window } from "../test/electron.ts";
import { openFromMenu, promise, settled } from "../test/layout-window.ts";
import { boxOf } from "../test/palette-home.ts";
import { openedOn } from "../test/no-workspace.ts";
import { pointerAway, treeOf } from "../test/session-menus.ts";
import { choose } from "../test/session-pins.ts";
import {
  chooseModel,
  chooseWorkspace,
  focusedName,
  newButton,
  newPage,
  pressNew,
  rowsOf,
  send,
  sessionsOf,
  typeMessage,
  twoWorkspaces,
} from "../test/new-session.ts";
import { FirstParty, holding, replyTo, toolDone } from "../test/pico.ts";

const Listed = Schema.Array(Schema.Struct({ id: Schema.String, cwd: Schema.String }));

const frames = (window: Parameters<typeof newPage>[0]) =>
  Effect.map(window.pageFrames, (all) =>
    all.map((run) => JSON.parse(run.sessions) as Array<Array<string>>),
  );

// Every frame from the one at index from on, empty ones too, has exactly count rows, and each is in No
// workspace when inGroup is set, whatever the reply does meanwhile.
const frameRows = (
  all: ReadonlyArray<Array<Array<string>>>,
  from: number,
  count: number,
  inGroup = true,
) => {
  const after = all.slice(from);
  expect(after.length).toBeGreaterThan(0);
  for (const groups of after) {
    const rows = groups.flatMap(([label, ...ids]) => ids.map(() => label ?? ""));
    expect(rows).toHaveLength(count);
    if (inGroup) expect(new Set(rows)).toStrictEqual(new Set(["No workspace"]));
  }
};

// The index of the last frame drawn so far, after a pause that lets the frames of what the page shows arrive.
const mark = (window: Window) =>
  Effect.andThen(
    promise(() => window.page.waitForTimeout(300)),
    Effect.map(frames(window), (all) => Math.max(0, all.length - 1)),
  );

// Whether a tool result of the entries holds one of the texts.
const printedIn = (
  entries: ReadonlyArray<{ kind: string; data: unknown }>,
  texts: ReadonlyArray<string>,
) => {
  const printed = JSON.stringify(
    entries.filter(({ kind }) => kind === "tool-result").map(({ data }) => data),
  );
  return texts.some((text) => printed.includes(text));
};

const Printed = Schema.Struct({
  entries: Schema.Array(Schema.Struct({ kind: Schema.String, data: Schema.Unknown })),
});

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("a new session in no workspace, in the desktop window", (it) => {
  it.effect(
    "is chosen from the workspace menu below the separator, is sent without a question, runs in a folder of its own and shows once under No workspace in every frame",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* twoWorkspaces;
        const window = yield* openedOn(home.home, true);
        yield* pressNew(window);
        const page = newPage(window);
        expect(yield* promise(() => page.workspace.innerText())).toBe("demo");
        yield* promise(() => page.workspace.click());
        const menu = window.page.getByRole("menu");
        yield* promise(() => menu.waitFor());
        expect(
          yield* promise(() =>
            menu
              .locator('[role^="menuitem"], [role="separator"]')
              .evaluateAll((all) =>
                all.map((each) => `${each.getAttribute("role")} ${each.textContent}`.trim()),
              ),
          ),
        ).toStrictEqual([
          "menuitemradio demo",
          "menuitemradio site",
          "separator",
          "menuitemradio No workspace",
          "menuitem New workspace…",
        ]);
        yield* promise(() => menu.getByRole("menuitemradio", { name: "No workspace" }).click());
        yield* promise(() => menu.waitFor({ state: "hidden" }));
        expect(yield* promise(() => page.workspace.innerText())).toBe("No workspace");
        expect(yield* promise(() => page.workspace.getAttribute("aria-label"))).toBe(
          "Workspace: No workspace",
        );
        expect(yield* promise(() => page.section.locator("span", { hasText: "/" }).count())).toBe(
          0,
        );
        expect(yield* promise(() => page.heading.innerText())).toBe("What should we do?");
        yield* chooseModel(window, "opus-5-5");
        yield* typeMessage(window, "tool: pwd");
        yield* settled(rowsOf(window), (rows) => rows[0]?.[0] === "No workspace");
        const sentAt = yield* mark(window);
        yield* send(window);
        yield* promise(() =>
          window.page.locator('section[aria-label^="Session "]').getByText(toolDone).waitFor(),
        );
        yield* settled(rowsOf(window), (rows) => rows.length === 3 && rows[0]?.length === 2);
        expect(yield* rowsOf(window)).toStrictEqual([
          ["No workspace", "tool: pwd"],
          ["demo"],
          ["site"],
        ]);
        expect(yield* sessionsOf(home.home)).toStrictEqual([" | claude-opus-5-5 | tool: pwd +0"]);
        yield* promise(() => window.page.waitForTimeout(2500));
        frameRows(yield* frames(window), sentAt, 1);

        const listed = yield* Effect.flatMap(
          script("pico/transcript/list", {}),
          Schema.decodeUnknownEffect(Listed),
        );
        const [session] = listed;
        expect(listed).toHaveLength(1);
        expect(session?.cwd).toMatch(new RegExp(`/none/${session?.id}$`, "u"));
        const cwd = session?.cwd ?? "";
        const folder = yield* Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          return [(yield* fs.stat(cwd)).type, yield* fs.readDirectory(cwd)];
        }).pipe(Effect.provide(BunFileSystem.layer));
        expect(folder).toStrictEqual(["Directory", []]);
        const { entries } = yield* Effect.flatMap(
          script("pico/transcript/read", { session: session?.id ?? "" }),
          Schema.decodeUnknownEffect(Printed),
        );
        const real = yield* Effect.gen(function* () {
          const fs = yield* FileSystem.FileSystem;
          return yield* fs.realPath(cwd);
        }).pipe(Effect.provide(BunFileSystem.layer));
        expect(printedIn(entries, [cwd, real])).toBe(true);
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "starts the next session in no workspace from the button, Mod+N, the New tab box and Mod+K while the conversation of a session in none is current, and in the workspace of a conversation in site",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* openedOn(home.home);
        yield* pressNew(window);
        yield* promise(() => newPage(window).workspace.click());
        yield* promise(() =>
          window.page.getByRole("menuitemradio", { name: "No workspace" }).click(),
        );
        yield* chooseModel(window, "opus-5-5");
        yield* typeMessage(window, "hello");
        yield* send(window);
        yield* promise(() =>
          window.page
            .locator('section[aria-label^="Session "]')
            .getByText(replyTo("hello"))
            .waitFor(),
        );
        const chip = () =>
          promise(() =>
            window.page
              .locator('section[aria-label="New session"]')
              .getByRole("button", { name: /^(?:Workspace: |Choose a workspace$)/u })
              .innerText(),
          );
        const backToSession = () =>
          promise(() => treeOf(window).getByRole("button", { name: "hello", exact: true }).click());
        yield* promise(() => newButton(window).click());
        yield* settled(chip(), (label) => label === "No workspace");
        yield* backToSession();
        yield* promise(() => window.page.keyboard.press("ControlOrMeta+n"));
        yield* settled(chip(), (label) => label === "No workspace");
        yield* backToSession();
        yield* openFromMenu(window, "New session");
        yield* settled(chip(), (label) => label === "No workspace");
        yield* backToSession();
        yield* promise(() => window.page.keyboard.press("ControlOrMeta+k"));
        yield* promise(() => boxOf(window).waitFor());
        yield* promise(() => window.page.keyboard.type("New session"));
        yield* promise(() =>
          window.page
            .getByTestId("palette-ui/option")
            .filter({ hasText: /^New session/u })
            .click(),
        );
        yield* settled(chip(), (label) => label === "No workspace");

        yield* chooseWorkspace(window, "site");
        yield* typeMessage(window, "in site");
        yield* send(window);
        yield* promise(() =>
          window.page
            .locator('section[aria-label^="Session "]')
            .getByText(replyTo("in site"))
            .waitFor(),
        );
        yield* promise(() => newButton(window).click());
        yield* settled(chip(), (label) => label === "site");
      }).pipe(Effect.scoped),
    300_000,
  );

  it.effect(
    "is picked by the keyboard alone with the focus back on the chip, is kept as the same draft by New session and across a reload, and moves between No workspace and a workspace in the tree",
    () =>
      Effect.gen(function* () {
        const { home } = yield* twoWorkspaces;
        const window = yield* openedOn(home.home);
        yield* pressNew(window);
        const press = (...keys: ReadonlyArray<string>) =>
          Effect.forEach(keys, (key) => promise(() => window.page.keyboard.press(key)));
        yield* promise(() => newPage(window).workspace.focus());
        yield* press("ArrowDown", "ArrowDown", "ArrowDown");
        yield* settled(focusedName(window), (name) => name === "No workspace");
        yield* press("Enter");
        yield* settled(focusedName(window), (name) => name === "Workspace: No workspace");
        yield* promise(() => newPage(window).field.fill("keep me"));
        yield* settled(rowsOf(window), (rows) => rows[0]?.[0] === "No workspace");
        expect(yield* rowsOf(window)).toStrictEqual([
          ["No workspace", "keep me Draft"],
          ["demo"],
          ["site"],
        ]);
        yield* chooseWorkspace(window, "site");
        yield* settled(rowsOf(window), (rows) => rows[1]?.length === 2);
        expect(yield* rowsOf(window)).toStrictEqual([["demo"], ["site", "keep me Draft"]]);
        yield* chooseWorkspace(window, "No workspace");
        yield* settled(rowsOf(window), (rows) => rows[0]?.[0] === "No workspace");

        yield* promise(() => newPage(window).field.fill(""));
        yield* pressNew(window);
        expect(yield* promise(() => newPage(window).workspace.innerText())).toBe("No workspace");
        yield* promise(() => window.page.reload());
        yield* settled(
          promise(() => newPage(window).workspace.innerText()),
          (label) => label === "No workspace",
        );
      }).pipe(Effect.scoped),
    300_000,
  );
  it.effect(
    "keeps exactly one row per session in every frame of a send with the reply held back, with the pointer over the list and in Needs you first, and starts in no workspace again from an archived session in none",
    () =>
      Effect.gen(function* () {
        const { home, script } = yield* twoWorkspaces;
        const window = yield* openedOn(home.home, true);
        yield* pressNew(window);
        yield* promise(() => newPage(window).workspace.click());
        yield* promise(() =>
          window.page.getByRole("menuitemradio", { name: "No workspace" }).click(),
        );
        yield* chooseModel(window, "opus-5-5");
        const chip = () => promise(() => newPage(window).workspace.innerText());
        const reply = (text: string) =>
          promise(() =>
            window.page
              .locator('section[aria-label^="Session "]')
              .getByText(replyTo(text))
              .waitFor(),
          );

        yield* typeMessage(window, holding("held"));
        yield* settled(rowsOf(window), (rows) => rows[0]?.[0] === "No workspace");
        const held = yield* mark(window);
        yield* send(window);
        yield* settled(rowsOf(window), (rows) => rows[0]?.length === 2);
        yield* promise(() => window.page.waitForTimeout(2500));
        frameRows(yield* frames(window), held, 1);

        yield* pressNew(window);
        yield* settled(chip(), (label) => label === "No workspace");
        yield* typeMessage(window, "over");
        yield* settled(rowsOf(window), (rows) => rows[0]?.length === 3);
        yield* promise(() => treeOf(window).hover());
        const over = yield* mark(window);
        yield* promise(() => window.page.keyboard.press("Enter"));
        yield* reply("over");
        yield* promise(() => window.page.waitForTimeout(2500));
        frameRows(yield* frames(window), over, 2);

        yield* choose(window, "Needs you first");
        yield* pointerAway(window, treeOf(window));
        yield* pressNew(window);
        yield* settled(chip(), (label) => label === "No workspace");
        yield* typeMessage(window, "first");
        yield* settled(rowsOf(window), (rows) => rows.flat().includes("first Draft"));
        const needs = yield* mark(window);
        yield* send(window);
        yield* reply("first");
        yield* promise(() => window.page.waitForTimeout(2500));
        frameRows(yield* frames(window), needs, 3, false);

        const sessions = yield* Effect.flatMap(
          script("pico/transcript/list", {}),
          Schema.decodeUnknownEffect(Listed),
        );
        yield* script("pico/loop/archive", { session: sessions.at(-1)?.id ?? "", archived: true });
        yield* promise(() => newButton(window).click());
        yield* settled(chip(), (label) => label === "No workspace");
      }).pipe(Effect.scoped),
    300_000,
  );
});
