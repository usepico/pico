const credentials = "plugins/models-next/src/credentials.test.ts";
const keys = "come from omp's agent.db alone, never from the environment, even when omp holds none";
const readOnly =
  "stays byte for byte as it was through a reply, a usage limit, a refused key and a 503";
const expired = "fails a call on an expired login before any request, and renews nothing";
const linked =
  "change nothing through a link put where pico keeps the copy, at setup or before a copy";

export default [
  {
    id: "models-next: pi-ai opens omp's agent.db itself",
    file: "plugins/models-next/src/credentials.ts",
    find: "            const copy = yield* memoryCopy(fs, bytes, dir);",
    replace: "            const copy = new Database(file);",
    catcher: { test: credentials, title: readOnly },
  },
  {
    id: "models-next: pi-ai renews omp's logins",
    file: "plugins/models-next/src/credentials.ts",
    find: "      refreshOAuthCredential: async (provider) => {\n        refreshes.set(provider, (refreshes.get(provider) ?? 0) + 1);\n        throw new Error(`pico/models refreshes no ${provider} login`);\n      },\n",
    replace: "",
    catcher: { test: credentials, title: expired },
  },
  {
    id: "models-next: a new omp login waits for a restart",
    file: "plugins/models-next/src/credentials.ts",
    find: "          if (latest?.digest !== digest) {",
    replace: "          if (latest === undefined) {",
    catcher: {
      test: credentials,
      title: "reaches the next call when omp logs in after pico started",
    },
  },
  {
    id: "models-next: a missing file goes unnoticed",
    file: "plugins/models-next/src/credentials.ts",
    find: "          if (!(yield* fs.exists(file)))\n",
    replace: "          if (!(yield* fs.exists(file)) && Math.random() > 2)\n",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file is missing, and create no file",
    },
  },
  {
    id: "models-next: one refused login marks every later call",
    file: "plugins/models-next/src/credentials.ts",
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
    id: "models-next: a key from the environment is sent",
    file: "plugins/models-next/src/credentials.ts",
    find: "    const key = stored(resolved);",
    replace: '    const key = typeof resolved === "object" ? resolved : undefined;',
    catcher: { test: credentials, title: keys },
  },
  {
    id: "models-next: a stored key names an environment variable",
    file: "plugins/models-next/src/credentials.ts",
    find: "    configValueResolver: async (config) => config,\n",
    replace: "",
    catcher: {
      test: credentials,
      title: "take a stored key as the key itself, though an environment variable has its name",
    },
  },
  {
    id: "models-next: a change that keeps the file's size goes unseen",
    file: "plugins/models-next/src/credentials.ts",
    find: '  [db, ...Option.toArray(wal)].map((bytes) => Bun.hash(bytes).toString(36)).join(":");',
    replace: '  [db, ...Option.toArray(wal)].map((bytes) => bytes.length).join(":");',
    catcher: {
      test: credentials,
      title: "follow omp's file when it changes in place and keeps its size and times",
    },
  },
  {
    id: "models-next: a sealed login reads as no login",
    file: "plugins/models-next/src/credentials.ts",
    find: 'refusal = sealed(provider) ? "Sealed" : "NoCredentials";',
    replace: 'refusal = "NoCredentials";',
    catcher: {
      test: credentials,
      title: "fail a call whose login omp sealed before any request, naming why",
    },
  },
  {
    id: "models-next: a key from the environment outranks omp's keys in rotation",
    file: "plugins/models-next/src/credentials.ts",
    find: "    markLogins(copy);\n",
    replace: "",
    catcher: {
      test: credentials,
      title:
        "rotate among omp's keys after a 401 while the environment holds a key for the provider",
    },
  },
  {
    id: "models-next: an agent.db pi-ai cannot read stops the daemon's call with a defect",
    file: "plugins/models-next/src/credentials.ts",
    find: "            const made = yield* Effect.tryPromise({ try: () => opened(copy), catch: reason });",
    replace: "            const made = yield* Effect.promise(() => opened(copy));",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file when it holds credentials in a shape pi-ai cannot read, and read it once omp rewrites it",
    },
  },
  {
    id: "models-next: a copy of omp's logins a crash left stays in pico's data dir",
    file: "plugins/models-next/src/copy-dir.ts",
    find: "    yield* fs.chmod(dir, 0o700);\n    yield* clear(fs, dir);\n",
    replace: "    yield* fs.chmod(dir, 0o700);\n",
    catcher: {
      test: credentials,
      title: "leave no copy of omp's logins in pico's data dir, also one a crash left there",
    },
  },
  {
    id: "models-next: setup chmods and empties the directory a link in the copy's place points at",
    file: "plugins/models-next/src/copy-dir.ts",
    find: '    if (Option.isSome(entry) && entry.value.type !== "Directory") yield* fs.remove(dir);\n',
    replace: "",
    catcher: { test: credentials, title: linked },
  },
  {
    id: "models-next: a copy of omp's logins goes through a link put in its directory's place",
    file: "plugins/models-next/src/credentials.ts",
    find: "  Effect.gen(function* () {\n    yield* ownDir(fs, dir);\n    const copy",
    replace: "  Effect.gen(function* () {\n    yield* clear(fs, dir);\n    const copy",
    catcher: { test: credentials, title: linked },
  },
  {
    id: "models-next: a file that is not SQLite fails as out of memory",
    file: "plugins/models-next/src/credentials.ts",
    find: '          opened.query("SELECT count(*) FROM sqlite_schema").get();\n',
    replace: "",
    catcher: {
      test: credentials,
      title: "fail a call naming the file when it is not an SQLite database",
    },
  },
  {
    id: "models-next: a refused key tells the user to run omp's /login",
    file: "plugins/models-next/src/call-model.ts",
    find: '  error._tag === "Rejected" && error.status === 401\n',
    replace: '  error._tag === "Rejected" && error.status === 4010\n',
    catcher: {
      test: credentials,
      title: "fail a call whose key the provider refuses in pico's words, keeping the status",
    },
  },
];
