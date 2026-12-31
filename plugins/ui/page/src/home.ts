import { resolve } from "node:path";
import type { Launch } from "./launch.ts";

// isDefault is whether it is the one `usepico` finds without being told.
export type Home =
  | { readonly _tag: "Home"; readonly dir: string; readonly isDefault: boolean }
  | { readonly _tag: "NoHome"; readonly problem: string };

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
export const launchOf = (home: Home): Launch =>
  home._tag === "Home" ? { _tag: "Home", serverDir: `${home.dir}/data/@usepico/server` } : home;

export const homeFrom = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  platform: NodeJS.Platform,
): Home => {
  const option = homeOption(argv);
  if (option._tag === "Invalid") return { _tag: "NoHome", problem: option.problem };
  const set = (name: string) => {
    const value = env[name];
    return value === undefined || value === "" ? undefined : value;
  };
  const told = option._tag === "Given" ? option.dir : set("PICO_HOME");
  if (told !== undefined) return { _tag: "Home", dir: resolve(told), isDefault: false };
  // The pico launcher's fallback home is .pico-next in the user's home directory.
  const userDir = set(platform === "win32" ? "USERPROFILE" : "HOME");
  return userDir === undefined
    ? { _tag: "NoHome", problem: "could not find a home: pass --home <dir> or set PICO_HOME" }
    : { _tag: "Home", dir: resolve(userDir, ".pico-next"), isDefault: true };
};

export const launchFrom = (...given: Parameters<typeof homeFrom>): Launch =>
  launchOf(homeFrom(...given));
