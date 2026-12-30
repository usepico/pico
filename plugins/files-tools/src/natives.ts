import type * as PiNatives from "@oh-my-pi/pi-natives";

// pi-natives loads its addon as its module evaluates, and deletes the older versions it finds in
// PI_NATIVES_DIR, ~/.omp/natives by default; pico/files-tools points it at a directory that never exists. The
// load is synchronous, so no other plugin's load can run while the variable is set, and it puts the
// environment back as it found it, even while pico/pi-providers loads pi with its own directory set.
const load = (): typeof PiNatives => {
  const before: Readonly<Record<string, string | undefined>> = { ...Bun.env };
  Bun.env.PI_NATIVES_DIR = Bun.fileURLToPath(new URL("../native", import.meta.url));
  try {
    // oxlint-disable-next-line typescript/no-require-imports -- an import() would let other code run while PI_NATIVES_DIR is set
    return require("@oh-my-pi/pi-natives");
  } finally {
    for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];
    for (const [name, value] of Object.entries(before))
      if (Bun.env[name] !== value) Bun.env[name] = value;
  }
};

let loaded: typeof PiNatives | undefined;

export const natives = () => (loaded ??= load());

type Glob = typeof PiNatives.glob;

let replacement: Glob | undefined;

export const nativeGlob: Glob = (options) => natives().glob(options);

// find lists folders through this, so a test can stand in for the native module at its one call.
export const glob: Glob = (options) => (replacement ?? nativeGlob)(options);

export const replaceGlob = (next: Glob | undefined) => {
  replacement = next;
};
