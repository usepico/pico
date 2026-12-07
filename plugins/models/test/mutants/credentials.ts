const credentials = "plugins/models/src/credentials.test.ts";
const keys = "come from omp's agent.db alone, never from the environment, even when omp holds none";
const readOnly =
  "stays byte for byte as it was through a reply, a usage limit, a refused key and a 503";
const expired = "fails a call on an expired login before any request, and renews nothing";

export default [
  {
    id: "models: pi-ai opens omp's agent.db itself",
    file: "plugins/models/src/credentials.ts",
    find: "            const copy = yield* memoryCopy(fs, bytes, dir);",
    replace: "            const copy = new Database(file);",
    catcher: { test: credentials, title: readOnly },
  },
  {
    id: "models: pi-ai renews omp's logins",
    file: "plugins/models/src/credentials.ts",
    find: "      refreshOAuthCredential: async (provider) => {\n        refreshes.set(provider, (refreshes.get(provider) ?? 0) + 1);\n        throw new Error(`pico/models refreshes no ${provider} login`);\n      },\n",
    replace: "",
    catcher: { test: credentials, title: expired },
  },
  {
    id: "models: a new omp login waits for a restart",
    file: "plugins/models/src/credentials.ts",
    find: "          if (latest?.digest !== digest) {",
    replace: "          if (latest === undefined) {",
    catcher: {
      test: credentials,
      title: "reaches the next call when omp logs in after pico started",
    },
  },
  {
    id: "models: a missing file goes unnoticed",
    file: "plugins/models/src/credentials.ts",
    find: "          if (!(yield* fs.exists(file)))\n",
    replace: "          if (!(yield* fs.exists(file)) && Math.random() > 2)\n",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file is missing, and create no file",
    },
  },
  {
    id: "models: one refused login marks every later call",
    file: "plugins/models/src/credentials.ts",
    find: "  return { apiKey, refusal: () => refusal, sent: () => [...sent] };",
    replace:
      '  return {\n    apiKey,\n    refusal: () => ((refreshes.get(provider) ?? 0) > 0 ? "Expired" : refusal),\n    sent: () => [...sent],\n  };',
    catcher: {
      test: credentials,
      title:
        "fails a call whose login the provider refuses, and leaves the next call's failure its own",
    },
  },
  {
    id: "models: a key from the environment is sent",
    file: "plugins/models/src/credentials.ts",
    find: "    const key = stored(resolved);",
    replace: '    const key = typeof resolved === "object" ? resolved : undefined;',
    catcher: { test: credentials, title: keys },
  },
  {
    id: "models: a stored key names an environment variable",
    file: "plugins/models/src/credentials.ts",
    find: "    configValueResolver: async (config) => config,\n",
    replace: "",
    catcher: {
      test: credentials,
      title: "take a stored key as the key itself, though an environment variable has its name",
    },
  },
  {
    id: "models: a change that keeps the file's size goes unseen",
    file: "plugins/models/src/credentials.ts",
    find: '  [db, ...Option.toArray(wal)].map((bytes) => Bun.hash(bytes).toString(36)).join(":");',
    replace: '  [db, ...Option.toArray(wal)].map((bytes) => bytes.length).join(":");',
    catcher: {
      test: credentials,
      title: "follow omp's file when it changes in place and keeps its size and times",
    },
  },
  {
    id: "models: a sealed login reads as no login",
    file: "plugins/models/src/credentials.ts",
    find: 'refusal = sealed(provider) ? "Sealed" : "NoCredentials";',
    replace: 'refusal = "NoCredentials";',
    catcher: {
      test: credentials,
      title: "fail a call whose login omp sealed before any request, naming why",
    },
  },
  {
    id: "models: a key from the environment outranks omp's keys in rotation",
    file: "plugins/models/src/credentials.ts",
    find: "    markLogins(copy);\n",
    replace: "",
    catcher: {
      test: credentials,
      title:
        "rotate among omp's keys after a 401 while the environment holds a key for the provider",
    },
  },
  {
    id: "models: an agent.db pi-ai cannot read stops the daemon's call with a defect",
    file: "plugins/models/src/credentials.ts",
    find: "            const made = yield* Effect.tryPromise({ try: () => opened(copy), catch: reason });",
    replace: "            const made = yield* Effect.promise(() => opened(copy));",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file when it holds credentials in a shape pi-ai cannot read, and read it once omp rewrites it",
    },
  },
];
