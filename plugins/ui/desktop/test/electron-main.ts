import { shell } from "electron";

const opened: Array<string> = [];
const record = (url: string) => Promise.resolve(void opened.push(url));
shell.openExternal = record;
if (shell.openExternal !== record) throw new Error("shell.openExternal was not replaced");
Object.assign(globalThis, { opened });
await import("../src/main/main.ts");
