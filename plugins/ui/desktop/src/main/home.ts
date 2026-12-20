import { resolve } from "node:path";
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

export const launchFrom = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
): Launch => {
  const option = homeOption(argv);
  switch (option._tag) {
    case "Given":
      return { _tag: "Home", serverDir: serverDirIn(option.dir) };
    case "Invalid":
      return { _tag: "NoHome", problem: option.problem };
    case "Absent": {
      const set = env["PICO_HOME"];
      return set !== undefined && set !== ""
        ? { _tag: "Home", serverDir: serverDirIn(set) }
        : { _tag: "NoHome", problem: "could not find a home: pass --home <dir> or set PICO_HOME" };
    }
  }
};
