import { app, dialog, shell } from "electron";
import * as Schema from "effect/Schema";

const harness = {
  opened: new Array<string>(),
  unguardedWindows: 0,
  // How each folder dialog ends, in turn: with a folder, cancelled, or with why it could not open.
  // One without an answer is cancelled.
  folders: new Array<{ readonly folder: string | null } | { readonly problem: string }>(),
  // The options of each folder dialog that opened.
  dialogs: new Array<unknown>(),
};
const record = (url: string) => Promise.resolve(void harness.opened.push(url));
const answer = async (...args: ReadonlyArray<unknown>) => {
  harness.dialogs.push(args.at(-1));
  const next = harness.folders.shift() ?? { folder: null };
  if ("problem" in next) throw new Error(next.problem);
  return next.folder === null
    ? { canceled: true, filePaths: [] }
    : { canceled: false, filePaths: [next.folder] };
};
app.on("browser-window-created", () => {
  if (shell.openExternal !== record || dialog.showOpenDialog !== answer)
    harness.unguardedWindows += 1;
});
shell.openExternal = record;
dialog.showOpenDialog = answer;
Object.assign(globalThis, { harness });

const root = new URL("../", import.meta.url);
const packageJson: { readonly default: unknown } = await import(
  new URL("package.json", root).href,
  {
    with: { type: "json" },
  }
);
const { main } = Schema.decodeUnknownSync(Schema.Struct({ main: Schema.String }))(
  packageJson.default,
);
await import(new URL(main, root).href);
