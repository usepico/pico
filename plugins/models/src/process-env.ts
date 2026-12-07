// pi-utils, which pi-ai and pi-catalog import, copies ~/.env and omp's own .env files into the
// process environment when it loads, and every process the daemon starts would inherit them. This
// module loads before them and puts the environment back.
const before: Readonly<Record<string, string | undefined>> = { ...Bun.env };

export const restoreProcessEnv = (): void => {
  for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];
  for (const [name, value] of Object.entries(before))
    if (Bun.env[name] !== value) Bun.env[name] = value;
};
