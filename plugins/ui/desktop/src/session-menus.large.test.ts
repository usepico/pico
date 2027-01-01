import { expect, layer } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import { tempDir } from "@usepico/kernel/testing";
import { makeDirectory } from "@usepico/ui-page/testing";
import { BuiltApp, envWith, openApp } from "../test/electron.ts";
import { panels, pickSidebar, promise, sessionRow, settled } from "../test/layout-window.ts";
import { newPage } from "../test/new-session.ts";
import { FirstParty, holding, picoHomeWith, scriptOn, startDaemon } from "../test/pico.ts";
import { rowsIn } from "../test/session-tree.ts";
import {
  copiedIn,
  menuItems,
  noticeOf,
  standInForClipboard,
  statesOf,
  treeOf,
} from "../test/session-menus.ts";

const model = { provider: "anthropic", model: "claude-fable-5" };
const [s1, s2] = [1, 2].map((n) => `01KDVDNA006WS0A7AS7VS1T4Q${n}`) as [string, string];
const tree = "Sessions";

let inputs = 0;
const input = () => `01KDVDNAZ9GMVY4WV00001${String((inputs += 1)).padStart(4, "0")}`;

const start = Effect.gen(function* () {
  const home = yield* picoHomeWith();
  const daemon = yield* startDaemon(home);
  const script = yield* scriptOn(home.home);
  const project = `${home.dir}/harbor`;
  yield* makeDirectory(project);
  const create = (name: string, projects: ReadonlyArray<string>) =>
    Effect.map(
      script("pico/workspaces/create", { name, projects: [...projects] }),
      (made) => (made as { readonly id: string }).id,
    );
  const harbor = yield* create("harbor", [project]);
  const bare = yield* create("bare", []);
  for (const session of [s1, s2]) {
    yield* script("pico/loop/create", { id: session, cwd: project, model });
    yield* script("pico/workspaces/open", { workspace: harbor, session });
  }
  const workspaces = Effect.map(
    script("pico/workspaces/list", {}),
    (all) =>
      all as ReadonlyArray<{
        readonly id: string;
        readonly name: string;
        readonly projects: ReadonlyArray<string>;
        readonly archived: boolean;
      }>,
  );
  const window = yield* openApp(yield* BuiltApp, {
    userData: yield* tempDir,
    args: ["--home", home.home],
    env: envWith(yield* tempDir),
  });
  yield* standInForClipboard(window);
  yield* pickSidebar(window, tree);
  yield* promise(() =>
    treeOf(window).getByRole("region", { name: "harbor", exact: true }).waitFor(),
  );
  return { home, daemon, script, project, harbor, bare, workspaces, window };
});

const headings = (window: Parameters<typeof treeOf>[0]) =>
  promise(() => treeOf(window).getByRole("heading", { includeHidden: true }).allInnerTexts());

const rowsOf = (window: Parameters<typeof treeOf>[0]) =>
  promise(() =>
    rowsIn(treeOf(window)).evaluateAll((rows) =>
      rows.map((row) => row.getAttribute("title")?.split("\n").at(-1)),
    ),
  );

const rightClick = (window: Parameters<typeof treeOf>[0], target: ReturnType<typeof sessionRow>) =>
  promise(async () => {
    await target.click({ button: "right" });
    await window.page.getByRole("menu").waitFor();
  });

const pick = (window: Parameters<typeof treeOf>[0], name: string) =>
  promise(() => window.page.getByRole("menuitem", { name, exact: true }).click());

layer(Layer.mergeAll(BuiltApp.layer, FirstParty.layer), {
  excludeTestServices: true,
  timeout: "5 minutes",
})("the menus of the session tree in the desktop window", (it) => {
  it.effect(
    "open a session beside, copy its id, archive it with Undo, and ask before archiving one that runs",
    () =>
      Effect.gen(function* () {
        const { home, script, window } = yield* start;
        const { page } = window;
        const row = sessionRow(window, s1);

        yield* rightClick(window, row);
        expect(yield* menuItems(window)).toStrictEqual([
          "Pin",
          "Open to the side",
          "Copy ID",
          "Archive",
        ]);
        yield* pick(window, "Copy ID");
        yield* settled(noticeOf(window), (text) => text === "Copied the session ID");
        expect(yield* copiedIn(window)).toBe(s1);

        yield* rightClick(window, row);
        yield* pick(window, "Open to the side");
        yield* promise(() => page.locator(`section[aria-label="Session ${s1}"]`).waitFor());
        yield* rightClick(window, sessionRow(window, s2));
        yield* pick(window, "Open to the side");
        yield* promise(() => page.locator(`section[aria-label="Session ${s2}"]`).waitFor());
        yield* settled(panels(window), (shown) => shown.length === 2);

        yield* rightClick(window, row);
        yield* pick(window, "Archive");
        yield* promise(() => row.waitFor({ state: "detached" }));
        expect((yield* statesOf(home.home))[s1]?.archived).toBe(true);
        expect(yield* noticeOf(window)).toContain("Archived");
        yield* promise(() => treeOf(window).getByRole("button", { name: "Undo" }).click());
        yield* promise(() => row.waitFor());
        expect((yield* statesOf(home.home))[s1]?.archived).toBe(false);

        yield* script("pico/loop/send", { session: s2, id: input(), text: holding("x") });
        yield* settled(
          Effect.map(statesOf(home.home), (all) => all[s2]?.running),
          (running) => running === true,
        );
        yield* rightClick(window, sessionRow(window, s2));
        yield* pick(window, "Archive");
        const dialog = page.getByRole("alertdialog", { name: "Archive this session?" });
        yield* promise(() => dialog.waitFor());
        yield* promise(() => dialog.getByRole("button", { name: "Cancel" }).click());
        yield* promise(() => dialog.waitFor({ state: "detached" }));
        expect((yield* statesOf(home.home))[s2]).toMatchObject({ running: true, archived: false });
        expect(yield* rowsOf(window)).toStrictEqual([s2, s1]);

        yield* rightClick(window, sessionRow(window, s2));
        yield* pick(window, "Archive");
        yield* promise(() => dialog.getByRole("button", { name: "Archive and stop" }).click());
        yield* promise(() => sessionRow(window, s2).waitFor({ state: "detached" }));
        expect((yield* statesOf(home.home))[s2]).toMatchObject({ running: false, archived: true });
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "rename a workspace, change its folder, and archive it with its sessions and bring it back with Undo",
    () =>
      Effect.gen(function* () {
        const { home, script, harbor, bare, workspaces, window } = yield* start;
        const { page } = window;
        const heading = (name: string) =>
          treeOf(window).getByRole("heading", { name, includeHidden: true });
        const chat = newPage(window).section;
        yield* promise(() => treeOf(window).getByTestId("workspaces-ui/new-session").click());
        yield* promise(() => chat.getByRole("button", { name: "Workspace: harbor" }).waitFor());
        yield* promise(() => heading("harbor").click({ button: "right" }));
        expect(yield* menuItems(window)).toStrictEqual(["Rename", "Change folder…", "Archive"]);
        yield* pick(window, "Rename");
        const dialog = page.getByRole("dialog", { name: "Rename workspace" });
        const name = dialog.getByRole("textbox", { name: "Name" });
        yield* promise(() => name.fill(""));
        yield* promise(() => dialog.getByRole("button", { name: "Save" }).click());
        yield* promise(() => dialog.getByText("Enter a name.").waitFor());
        yield* promise(() => name.fill("relay"));
        yield* promise(() => dialog.getByRole("button", { name: "Save" }).click());
        yield* promise(() => dialog.waitFor({ state: "detached" }));
        yield* promise(() => heading("relay").waitFor());
        yield* promise(() => chat.getByRole("button", { name: "Workspace: relay" }).waitFor());
        expect((yield* workspaces).find(({ id }) => id === harbor)?.name).toBe("relay");

        yield* promise(() => heading("relay").click({ button: "right" }));
        yield* pick(window, "Change folder…");
        const folder = page.getByRole("dialog", { name: "Change folder" });
        const field = folder.getByRole("textbox");
        yield* promise(() => field.fill("relay"));
        yield* promise(() => folder.getByRole("button", { name: "Save" }).click());
        yield* promise(() =>
          folder
            .getByText("Enter the full path, such as /Users/me/app or C:\\Users\\me\\app.")
            .waitFor(),
        );
        yield* promise(() => field.fill("C:\\Users\\me\\relay"));
        yield* promise(() => folder.getByRole("button", { name: "Save" }).click());
        yield* promise(() =>
          folder
            .getByText(
              /could not be changed: .*Expected an absolute path, such as \/Users\/me\/app\b(?! or)/u,
            )
            .waitFor(),
        );
        yield* promise(() => field.fill(`${home.dir}/relay`));
        yield* promise(() => folder.getByRole("button", { name: "Save" }).click());
        yield* promise(() => folder.waitFor({ state: "detached" }));
        expect((yield* workspaces).find(({ id }) => id === harbor)?.projects).toStrictEqual([
          `${home.dir}/relay`,
        ]);

        yield* promise(() => heading("bare").click({ button: "right" }));
        yield* pick(window, "Change folder…");
        yield* promise(() => field.fill(`${home.dir}/bare`));
        yield* promise(() => folder.getByRole("button", { name: "Save" }).click());
        yield* promise(() => folder.waitFor({ state: "detached" }));
        expect((yield* workspaces).find(({ id }) => id === bare)?.projects).toStrictEqual([
          `${home.dir}/bare`,
        ]);

        yield* promise(() => heading("relay").click({ button: "right" }));
        yield* pick(window, "Archive");
        yield* promise(() => heading("relay").waitFor({ state: "detached" }));
        expect(yield* headings(window)).toStrictEqual(["bare"]);
        expect(
          (yield* script("pico/workspaces/list", { archived: true }) as never as Effect.Effect<
            ReadonlyArray<{ readonly id: string }>
          >).map(({ id }) => id),
        ).toStrictEqual([harbor]);
        expect(yield* noticeOf(window)).toContain("Archived relay");
        yield* promise(() => treeOf(window).getByRole("button", { name: "Undo" }).click());
        yield* promise(() => heading("relay").waitFor());
        expect((yield* rowsOf(window)).filter((id) => id === s1 || id === s2)).toStrictEqual([
          s1,
          s2,
        ]);
        const states = yield* statesOf(home.home);
        expect([states[s1]?.archived, states[s2]?.archived]).toStrictEqual([false, false]);
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "tell the user when pico is stopped, leave the row where it was, and keep Escape and the Menu key for the keyboard",
    () =>
      Effect.gen(function* () {
        const { daemon, window } = yield* start;
        const { page } = window;
        const row = sessionRow(window, s1);
        yield* promise(() => row.focus());
        yield* promise(() => page.keyboard.press("ContextMenu"));
        yield* promise(() => page.getByRole("menu").waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => page.getByRole("menu").waitFor({ state: "hidden" }));
        expect(yield* promise(() => row.evaluate((each) => each === document.activeElement))).toBe(
          true,
        );
        yield* promise(() => page.keyboard.press("Shift+F10"));
        yield* promise(() => page.getByRole("menu").waitFor());
        yield* promise(() => page.keyboard.press("Escape"));
        yield* promise(() => page.getByRole("menu").waitFor({ state: "hidden" }));

        yield* daemon.stop;
        yield* rightClick(window, row);
        yield* pick(window, "Archive");
        yield* settled(noticeOf(window), (text) => text.startsWith("Could not archive"));
        yield* promise(() => row.waitFor());
      }).pipe(Effect.scoped),
    240_000,
  );

  it.effect(
    "open on a long press of a row in a touch window, and the press does not also open the session",
    () =>
      Effect.gen(function* () {
        const { window } = yield* start;
        const { page } = window;
        const cdp = yield* promise(() => page.context().newCDPSession(page));
        yield* promise(() =>
          cdp.send("Emulation.setTouchEmulationEnabled", { enabled: true, maxTouchPoints: 1 }),
        );
        const box = yield* promise(() => sessionRow(window, s1).boundingBox());
        const point = { x: (box?.x ?? 0) + 40, y: (box?.y ?? 0) + (box?.height ?? 0) / 2 };
        yield* promise(async () => {
          await cdp.send("Input.dispatchTouchEvent", { type: "touchStart", touchPoints: [point] });
          await page.waitForTimeout(800);
          await page.getByRole("menu").waitFor();
          await cdp.send("Input.dispatchTouchEvent", { type: "touchEnd", touchPoints: [] });
        });
        expect(yield* menuItems(window)).toStrictEqual([
          "Pin",
          "Open to the side",
          "Copy ID",
          "Archive",
        ]);
        yield* promise(() => page.waitForTimeout(500));
        expect(yield* promise(() => page.locator('section[aria-label^="Session "]').count())).toBe(
          0,
        );
      }).pipe(Effect.scoped),
    240_000,
  );
});
