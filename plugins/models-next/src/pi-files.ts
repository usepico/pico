import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { getCodexClientVersion } from "@oh-my-pi/pi-catalog/wire/codex-version";
import { getInstallId, logger, setAgentDir } from "@oh-my-pi/pi-utils";

// A directory under /dev/null, where no file can be created.
const nowhere = "/dev/null/pico-models";

const changed = [
  "PI_CONFIG_DIR",
  "PI_CODING_AGENT_DIR",
  "OMP_PROFILE",
  "PI_PROFILE",
  "XDG_DATA_HOME",
  "XDG_STATE_HOME",
  "XDG_CACHE_HOME",
  "NODE_ENV",
] as const;

const uuid = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/iu;

const relativeTo = (home: string, path: string): string => {
  const from = home.split("/").filter(Boolean);
  const to = path.split("/").filter(Boolean);
  let shared = 0;
  while (shared < from.length && from[shared] === to[shared]) shared++;
  return [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
};

// pi-ai sends omp's install id with Codex and Claude requests, and pi-utils writes a new one under
// ~/.omp when omp has none. pico reads omp's id; without one, it keeps a new id in memory.
const ompInstallId = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const file = `${home}/${Bun.env.PI_CONFIG_DIR || ".omp"}/install-id`;
    const text = yield* fs.readFileString(file).pipe(Effect.orElseSucceed(() => ""));
    return uuid.test(text.trim());
  });

// pi-utils resolves the directories pi-ai writes to (its logs, the requests a provider refused
// with 400, a cached Codex version) under ~/.omp or $XDG_*_HOME/omp. pico points them all at a
// path where every write fails, and pins the Codex version pi-ai ships with, which pi-ai would
// otherwise look up on npm. It then puts the variables back, so the processes the daemon starts
// see the user's environment.
export const keepPiFilesOut = (home: string) =>
  Effect.gen(function* () {
    if (yield* ompInstallId(home)) getInstallId();
    const saved = changed.map((name) => [name, Bun.env[name]] as const);
    Bun.env.PI_CONFIG_DIR = relativeTo(home, nowhere);
    for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete Bun.env[name];
    setAgentDir(`${nowhere}/agent`);
    getInstallId();
    Bun.env.NODE_ENV = "test";
    getCodexClientVersion();
    for (const [name, value] of saved)
      if (value === undefined) delete Bun.env[name];
      else Bun.env[name] = value;
    logger.setTransports({ file: false, console: false });
  });
