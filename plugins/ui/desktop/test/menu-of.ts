// The application menu of an Electron app, as nested rows of role, label and accelerator.
import * as Effect from "effect/Effect";
import electronPath from "electron";
import { _electron, type ElectronApplication } from "playwright";
import { tempDir } from "@usepico/kernel/testing";
import { envWith } from "./electron.ts";
import { ownedBy, watcherCommonJs } from "./owner.ts";

export interface Row {
  readonly role: string | null;
  readonly label: string;
  readonly accelerator: string | null;
  readonly submenu: ReadonlyArray<Row> | null;
}

export const menuOf = (app: ElectronApplication): Promise<ReadonlyArray<Row>> =>
  app.evaluate(({ Menu }) => {
    const rows = (menu: Electron.Menu): ReadonlyArray<Row> =>
      menu.items.map((item) => ({
        role: item.role ?? null,
        label: item.label,
        accelerator: item.accelerator ? String(item.accelerator) : null,
        submenu: item.submenu ? rows(item.submenu) : null,
      }));
    const menu = Menu.getApplicationMenu();
    return menu === null ? [] : rows(menu);
  });

// What Electron gives an app that sets no menu of its own, read from an app that does nothing else.
export const defaultMenu = Effect.gen(function* () {
  const dir = yield* tempDir;
  yield* Effect.promise(() =>
    Promise.all([
      Bun.write(
        `${dir}/main.js`,
        `require("electron").app.on("window-all-closed", () => {});
${watcherCommonJs}`,
      ),
      Bun.write(`${dir}/package.json`, '{"name":"menu-probe","main":"main.js"}\n'),
    ]),
  );
  return yield* Effect.acquireUseRelease(
    Effect.promise(() =>
      _electron.launch({
        executablePath: electronPath as unknown as string,
        args: [dir, `--user-data-dir=${dir}/data`, "--background"],
        env: { ...envWith(dir), ...ownedBy(process.pid) },
      }),
    ),
    (app) => Effect.promise(() => menuOf(app)),
    (app) => Effect.promise(() => app.close()),
  );
});

// Each item with its path from the top, in order.
export const flat = (
  rows: ReadonlyArray<Row>,
  path: ReadonlyArray<string> = [],
): ReadonlyArray<{ readonly at: string } & Pick<Row, "role" | "label" | "accelerator">> =>
  rows.flatMap((row, n) => {
    const at = [...path, `${n}:${row.role ?? row.label}`];
    return [
      { at: at.join("/"), role: row.role, label: row.label, accelerator: row.accelerator },
      ...(row.submenu === null ? [] : flat(row.submenu, at)),
    ];
  });
