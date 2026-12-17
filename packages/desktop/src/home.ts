// The pico home the window shows, chosen the way the pico launcher chooses it: --home <dir> or
// --home=<dir>, else PICO_HOME, else ~/.pico-next.
export type Home =
  | { readonly _tag: "Home"; readonly dir: string }
  | { readonly _tag: "BadArguments"; readonly problem: string };

const homeOption = (argv: ReadonlyArray<string>): Home | undefined => {
  let found: string | undefined;
  for (let at = 0; at < argv.length; at++) {
    const arg = argv[at] ?? "";
    if (arg === "--") break;
    const attached = arg.startsWith("--home=") ? arg.slice("--home=".length) : undefined;
    if (arg !== "--home" && attached === undefined) continue;
    if (found !== undefined)
      return { _tag: "BadArguments", problem: "option '--home' cannot be given twice" };
    const next = argv[at + 1];
    const value = attached ?? (next !== undefined && !next.startsWith("-") ? next : "");
    if (attached === undefined && value !== "") at++;
    if (value === "")
      return { _tag: "BadArguments", problem: "option '--home' requires an argument" };
    found = value;
  }
  return found === undefined ? undefined : { _tag: "Home", dir: found };
};

export const homeFrom = (
  argv: ReadonlyArray<string>,
  env: Readonly<Record<string, string | undefined>>,
  userHome: string,
): Home => {
  const option = homeOption(argv);
  if (option !== undefined) return option;
  const set = env["PICO_HOME"];
  return { _tag: "Home", dir: set !== undefined && set !== "" ? set : `${userHome}/.pico-next` };
};

// pico/server writes its endpoint into its data dir, which the host names after its package.
export const serverDataDir = (home: string) => `${home}/data/@usepico/server`;
