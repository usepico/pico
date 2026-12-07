import { logger, refreshDirsFromEnv } from "@oh-my-pi/pi-utils";

// pi-ai keeps its logs and the requests a provider refused with 400 under ~/.omp, the directory
// pi-utils resolves once from PI_CONFIG_DIR, a path relative to the home directory. pico points
// that resolution at its own directory, then restores the variable so child processes still see
// the user's environment. Both paths are absolute.
export const keepPiFilesIn = (home: string, dir: string): void => {
  const from = home.split("/").filter(Boolean);
  const to = dir.split("/").filter(Boolean);
  let shared = 0;
  while (shared < from.length && from[shared] === to[shared]) shared++;
  const before = Bun.env.PI_CONFIG_DIR;
  Bun.env.PI_CONFIG_DIR = [...from.slice(shared).map(() => ".."), ...to.slice(shared)].join("/");
  refreshDirsFromEnv();
  if (before === undefined) delete Bun.env.PI_CONFIG_DIR;
  else Bun.env.PI_CONFIG_DIR = before;
  logger.setTransports({ file: false, console: false });
};
