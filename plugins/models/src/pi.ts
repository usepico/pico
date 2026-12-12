import * as Effect from "effect/Effect";

// pi-utils, which pi-ai and pi-catalog import, copies ~/.env and omp's .env files into the process
// environment when it loads, and deletes the variables it deems unsafe; every process the daemon
// starts would inherit the change. pico/models loads pi here alone and puts the environment back.
const load = async () => {
  const before: Readonly<Record<string, string | undefined>> = { ...Bun.env };
  try {
    const [catalog, call, credentials, files] = await Promise.all([
      import("./catalog.ts"),
      import("./call-model.ts"),
      import("./credentials.ts"),
      import("./pi-files.ts"),
    ]);
    return { ...catalog, ...call, ...credentials, ...files };
  } finally {
    for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];
    for (const [name, value] of Object.entries(before))
      if (Bun.env[name] !== value) Bun.env[name] = value;
  }
};

let loading: ReturnType<typeof load> | undefined;

export const pi = Effect.promise(() => (loading ??= load()));
