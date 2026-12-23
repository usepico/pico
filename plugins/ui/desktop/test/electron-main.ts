import { app, shell } from "electron";
import * as Schema from "effect/Schema";

const harness = { opened: new Array<string>(), unguardedWindows: 0 };
const record = (url: string) => Promise.resolve(void harness.opened.push(url));
app.on("browser-window-created", () => {
  if (shell.openExternal !== record) harness.unguardedWindows += 1;
});
shell.openExternal = record;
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
