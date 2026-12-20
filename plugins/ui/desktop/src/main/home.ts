import { join, resolve } from "node:path";
import type { Launch } from "../launch.ts";

type HomeOption =
  | { readonly _tag: "Given"; readonly dir: string }
  | { readonly _tag: "Absent" }
  | { readonly _tag: "Invalid"; readonly problem: string };

const homeOption = (argv: ReadonlyArray<string>): HomeOption => {
  let found: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (arg === "--") break;
    const attached = arg.startsWith("--home=") ? arg.slice("--home=".length) : undefined;
    if (arg !== "--home" && attached === undefined) continue;
    if (found !== undefined)
      return { _tag: "Invalid", problem: "option '--home' cannot be given twice" };
    const next = argv[at + 1];
    const value = attached ?? (next !== undefined && !next.startsWith("-") ? next : "");
    if (attached === undefined && value !== "") at++;
    if (value === "") return { _tag: "Invalid", problem: "option '--home' requires an argument" };
    found = value;
  }
  return found === undefined ? { _tag: "Absent" } : { _tag: "Given", dir: found };
};

// pico/server keeps server.json in its data directory, which the host names after its package.
const serverDirIn = (home: string) => `${resolve(home)}/data/@usepico/server`;

// The pico launcher's fallback home is .pico-next in the user's home directory.
const userDirVar = process.platform === "win32" ? "USERPROFILE" : "HOME";

export const launchFrom = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
): Launch => {
  const option = homeOption(argv);
  if (option._tag === "Invalid") return { _tag: "NoHome", problem: option.problem };
  const set = (name: string) => {
    const value = env[name];
    return value === undefined || value === "" ? undefined : value;
  };
  const userDir = set(userDirVar);
  const home =
    option._tag === "Given"
      ? option.dir
      : (set("PICO_HOME") ?? (userDir === undefined ? undefined : join(userDir, ".pico-next")));
  return home === undefined
    ? { _tag: "NoHome", problem: "could not find a home: pass --home <dir> or set PICO_HOME" }
    : { _tag: "Home", serverDir: serverDirIn(home) };
};
