import { shell } from "electron";
import * as Schema from "effect/Schema";

const opened: Array<string> = [];
const record = (url: string) => Promise.resolve(void opened.push(url));
shell.openExternal = record;
if (shell.openExternal !== record) throw new Error("shell.openExternal was not replaced");
Object.assign(globalThis, { opened });

const app = new URL("../", import.meta.url);
const packageJson: { readonly default: unknown } = await import(new URL("package.json", app).href, {
  with: { type: "json" },
});
const { main } = Schema.decodeUnknownSync(Schema.Struct({ main: Schema.String }))(
  packageJson.default,
);
await import(new URL(main, app).href);
