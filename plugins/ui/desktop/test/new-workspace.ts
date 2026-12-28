// What a person does and sees with the form for a new workspace in the desktop window, whose system
// dialogs test/electron-main.ts answers.
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import type { Window } from "./electron.ts";
import { promise } from "./layout-window.ts";
import { scriptOn } from "./pico.ts";

export const formIn = ({ page }: Window) => {
  const form = page.getByRole("dialog", { name: "New workspace", exact: true });
  return {
    form,
    folder: form.getByRole("textbox", { name: "Folder (optional)" }),
    name: form.getByRole("textbox", { name: "Name", exact: true }),
    choose: form.getByRole("button", { name: "Choose folder…" }),
    create: form.getByRole("button", { name: /^Creat(?:e|ing…)$/u }),
    cancel: form.getByRole("button", { name: "Cancel" }),
    alerts: form.getByRole("alert"),
  };
};

export const typedIn = (window: Window) =>
  promise(async () => {
    const { folder, name } = formIn(window);
    return [await folder.inputValue(), await name.inputValue()];
  });

export const alertsIn = (window: Window) => promise(() => formIn(window).alerts.allInnerTexts());

// The label of the field that has the focus.
export const typedFocus = ({ page }: Window) =>
  promise(() =>
    page.evaluate(
      () => (document.activeElement as HTMLInputElement | null)?.labels?.[0]?.textContent ?? "",
    ),
  );

// The label of the field or the text of the button that has the focus.
export const focusNow = ({ page }: Window) =>
  promise(() =>
    page.evaluate(() => {
      const now = document.activeElement as HTMLInputElement | null;
      return now?.labels?.[0]?.textContent ?? now?.textContent ?? "";
    }),
  );

// Presses the keys, each named as an Electron accelerator, without a wait for what the page does with one.
export const burst = ({ app }: Window, keys: ReadonlyArray<string>) =>
  promise(() =>
    app.evaluate(({ BrowserWindow }, all) => {
      const [shown] = BrowserWindow.getAllWindows();
      if (shown === undefined) throw new Error("no window is open");
      const { webContents } = shown;
      for (const keyCode of all) {
        webContents.sendInputEvent({ type: "keyDown", keyCode });
        if (keyCode === "Enter" || keyCode === "Space" || keyCode.length === 1)
          webContents.sendInputEvent({ type: "char", keyCode });
        webContents.sendInputEvent({ type: "keyUp", keyCode });
      }
    }, keys),
  );

// Every heading the tree shows from now until read, in the order they came.
export const headingsSeen = ({ page }: Window) =>
  Effect.as(
    promise(() =>
      page.evaluate(() => {
        const seen = new Set<string>();
        const record = () => {
          for (const heading of document.querySelectorAll(
            'nav[aria-label="Sessions"] section > h2',
          ))
            seen.add(heading.textContent);
        };
        new MutationObserver(record).observe(document.body, {
          subtree: true,
          childList: true,
          characterData: true,
        });
        record();
        Object.assign(globalThis, { headingsSeen: seen });
      }),
    ),
    {
      read: promise(() =>
        page.evaluate(() => [
          ...(globalThis as unknown as { readonly headingsSeen: Set<string> }).headingsSeen,
        ]),
      ),
    },
  );

export const fill = (window: Window, { folder, name }: { folder?: string; name?: string }) =>
  promise(async () => {
    const form = formIn(window);
    if (folder !== undefined) await form.folder.fill(folder);
    if (name !== undefined) await form.name.fill(name);
  });

export const openForm = (window: Window, from: "tree" | "menu") =>
  promise(async () => {
    const { page } = window;
    if (from === "tree")
      await page
        .getByRole("navigation", { name: "Sessions" })
        .getByRole("button", { name: "New workspace" })
        .click();
    else {
      await page.getByRole("button", { name: /^(?:Workspace: |Choose a workspace$)/u }).click();
      await page.getByRole("menuitem", { name: "New workspace…" }).click();
    }
    await formIn(window).name.waitFor();
  });

type Folder = { readonly folder: string | null } | { readonly problem: string };
interface Harness {
  readonly harness: { readonly folders: Array<Folder>; readonly dialogs: Array<unknown> };
}

// Presses Choose folder…, which the system's dialog answers so.
export const chooseFolder = (window: Window, answer: Folder) =>
  promise(async () => {
    await window.app.evaluate((_electron, next) => {
      (globalThis as unknown as Harness).harness.folders.push(next);
    }, answer);
    await formIn(window).choose.click();
  });

export const folderDialogs = ({ app }: Window) =>
  promise(() => app.evaluate(() => (globalThis as unknown as Harness).harness.dialogs));

const Listed = Schema.Array(
  Schema.Struct({ id: Schema.String, name: Schema.String, projects: Schema.Array(Schema.String) }),
);

// Every open workspace pico has, each as its name and its folders.
export const workspacesOf = (home: string) =>
  Effect.gen(function* () {
    const script = yield* scriptOn(home);
    const listed = yield* Effect.flatMap(
      script("pico/workspaces/list", {}),
      Schema.decodeUnknownEffect(Listed),
    );
    return listed.map(({ name, projects }) => [name, ...projects]);
  }).pipe(Effect.orDie, Effect.scoped);
