const actions = "plugins/models/src/actions.test.ts";
const credentials = "plugins/models/src/credentials.test.ts";
const provider = "plugins/models/src/provider.test.ts";
const settings = "plugins/models/src/settings.test.ts";
const guard = "plugins/models/src/retry-guard.test.ts";
const daemon = "apps/daemon/src/models.test.ts";
const runs =
  "runs a session on main's model: the model calls an eager action and replies, and the next input replays the run with its signed thinking";
const egress =
  "contacts nothing but each api's model endpoint in production, writes nothing under the home directory or omp's directories, and leaves the daemon's environment as it was";
const unsupported = "plugins/models/src/unsupported.test.ts";
const refuseSetting =
  "refuse any role, custom ones too, that names a model or effort the catalog lacks";
const keys = "come from omp's agent.db alone, never from the environment, even when omp holds none";

const smallSet = "asks the model of role small when it is set, and main's model when it is not";
const smallUnset = "asks main's model for an unset small role, and answers which model it used";
const keeps = "is main's model when the session first loads, and stays when main changes";
const selects = "changes with models_select, which evicts the session";
const answers =
  "answers a anthropic-messages reply with its parts, the 4 usage numbers and native, offering only eager actions";
const signed = "replays a reply to the model that wrote it with its signed thinking";
const unsigned = "replays a reply a plugin edited, or another model wrote, without its signatures";
const readOnly =
  "stays byte for byte as it was through a reply, a usage limit, a refused key and a 503";
const expired = "fails a call on an expired login before any request, and renews nothing";

export default [
  {
    id: "models: every role resolves to main",
    file: "plugins/models/src/roles.ts",
    find: "  (Object.hasOwn(roles, role) ? roles[role] : undefined) ?? roles.main;",
    replace: "  roles.main;",
    catcher: { test: actions, title: smallSet },
  },
  {
    id: "models: an unset role is refused instead of resolving to main",
    file: "plugins/models/src/roles.ts",
    find: "  (Object.hasOwn(roles, role) ? roles[role] : undefined) ?? roles.main;",
    replace:
      "  (Object.hasOwn(roles, role) ? roles[role] : undefined) ?? `role ${role} has no model`;",
    catcher: { test: actions, title: smallUnset },
  },
  {
    id: "models: a provider outside the catalog reads as a missing model",
    file: "plugins/models/src/catalog.ts",
    find: "  if (!getBundledProviders().includes(ref.provider))\n",
    replace: "  if (Math.random() > 2)\n",
    catcher: {
      test: settings,
      title: "refuse any role, custom ones too, that names a model or effort the catalog lacks",
    },
  },
  {
    id: "models: main is optional",
    file: "plugins/models/src/settings.ts",
    find: "      main: CatalogModelName.pipe(Schema.annotateKey({ messageMissingKey: missingMain })),",
    replace: "      main: Schema.optionalKey(CatalogModelName),",
    catcher: { test: settings, title: "refuse a table without main, naming the setting to write" },
  },
  {
    id: "models: any effort passes",
    file: "plugins/models/src/catalog.ts",
    find: "  return efforts.some((each) => each === ref.effort)",
    replace: "  return true",
    catcher: {
      test: settings,
      title: "refuse any role, custom ones too, that names a model or effort the catalog lacks",
    },
  },
  {
    id: "models: a session follows main",
    file: "plugins/models/src/choices.ts",
    find: "        if (stored !== undefined) return refOf(stored);\n",
    replace: "        if (stored !== undefined) return first;\n",
    catcher: { test: actions, title: keeps },
  },
  {
    id: "models: models_select keeps the session cached",
    file: "plugins/models/src/index.ts",
    find: "                yield* Sessions.evict([session]);\n",
    replace: "",
    catcher: { test: actions, title: selects },
  },
  {
    id: "models: deferred actions go to the model as tools",
    file: "plugins/models/src/request.ts",
    find: 'action.expose === "eager"',
    replace: 'action.expose !== "never"',
    catcher: { test: provider, title: answers },
  },
  {
    id: "models: a reply keeps no native",
    file: "plugins/models/src/reply.ts",
    find: "  native: nativeOf(message),\n",
    replace: "",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models: cache writes are dropped",
    file: "plugins/models/src/reply.ts",
    find: "    cacheWrite: message.usage.cacheWrite,",
    replace: "    cacheWrite: 0,",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models: a reply cut by the output limit reads as ended",
    file: "plugins/models/src/reply.ts",
    find: '  stop: message.stopReason === "length" ? "length" : "end",',
    replace: '  stop: "end",',
    catcher: { test: provider, title: "answers a reply the output limit cut with stop length" },
  },
  {
    id: "models: replay drops native",
    file: "plugins/models/src/native.ts",
    find: "  if (Option.isNone(native)) return plain;",
    replace: "  return plain;",
    catcher: { test: provider, title: signed },
  },
  {
    id: "models: an edited reply replays its native whole",
    file: "plugins/models/src/native.ts",
    find: "  return Equal.equals(partsOf(signed.content), message.parts)",
    replace: "  return true",
    catcher: { test: provider, title: unsigned },
  },
  {
    id: "models: another model's reply replays with its native",
    file: "plugins/models/src/native.ts",
    find: "  const native = sameModel ? decodeNative(message.native) : Option.none();",
    replace: "  const native = decodeNative(message.native);",
    catcher: { test: provider, title: unsigned },
  },
  {
    id: "models: a model that left the catalog gets no hint",
    file: "plugins/models/src/call-model.ts",
    find: "          : `${target}; choose another model for this session with models_select`,",
    replace: "          : target,",
    catcher: {
      test: provider,
      title: "refuses a session's model that left the catalog without a request",
    },
  },
  {
    id: "models: pi-ai opens omp's agent.db itself",
    file: "plugins/models/src/credentials.ts",
    find: "            const { storage, refreshes } = authStorage(yield* memoryCopy(fs, bytes, dir));",
    replace: "            const { storage, refreshes } = authStorage(new Database(file));",
    catcher: { test: credentials, title: readOnly },
  },
  {
    id: "models: pi-ai renews omp's logins",
    file: "plugins/models/src/credentials.ts",
    find: "    refreshOAuthCredential: async (provider) => {\n      refreshes.set(provider, (refreshes.get(provider) ?? 0) + 1);\n      throw new Error(`pico/models refreshes no ${provider} login`);\n    },\n",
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
    id: "models: missing credentials get pi-ai's message",
    file: "plugins/models/src/call-model.ts",
    find: '        refusal === "NoCredentials"\n',
    replace: '        refusal === "NoCredentials" && Math.random() > 2\n',
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file holds no credentials for it",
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
    id: "models: pi-ai retries a transient status itself",
    file: "plugins/models/src/retry-guard.ts",
    find: '      headers.set("x-should-retry", "false");\n',
    replace: "",
    catcher: {
      test: guard,
      title: "anthropic-messages: a 500 is transient, in pi-ai's own words, after one request",
    },
  },
  {
    id: "models: pi-ai retries a broken connection itself",
    file: "plugins/models/src/retry-guard.ts",
    find: "    stopped = true;\n    own.abort();\n",
    replace: "    stopped = true;\n",
    catcher: {
      test: guard,
      title: "openai-responses: a refused connection is transient after one attempt",
    },
  },
  {
    id: "models: pi-ai retries a reply that failed mid-stream",
    file: "plugins/models/src/retry-guard.ts",
    find: "      if (error !== undefined) seen ??= {",
    replace: "      if (error !== undefined && Math.random() > 2) seen ??= {",
    catcher: {
      test: guard,
      title: "anthropic-messages: a reply that fails mid-stream is transient after one request",
    },
  },
  {
    id: "models: pi-ai retries a reply it cannot read",
    file: "plugins/models/src/retry-guard.ts",
    find: "      if (event === undefined) return stop(",
    replace: "      if (event === undefined && Math.random() > 2) return stop(",
    catcher: {
      test: guard,
      title: "anthropic-messages: a reply that cannot be read is transient after one request",
    },
  },
  {
    id: "models: pi-ai retries a connection dropped mid-reply",
    file: "plugins/models/src/retry-guard.ts",
    find: "          if (!interrupt.aborted && !stopped)\n            stop({",
    replace: "          if (Math.random() > 2)\n            stop({",
    catcher: {
      test: guard,
      title: "anthropic-messages: a connection dropped mid-reply is transient after one request",
    },
  },
  {
    id: "models: an interrupt leaves the request running",
    file: "plugins/models/src/retry-guard.ts",
    find: "    signal: AbortSignal.any([interrupt, own.signal]),",
    replace: "    signal: own.signal,",
    catcher: {
      test: guard,
      title: "stops its request when it is interrupted, and answers nothing",
    },
  },
  {
    id: "models: pi-ai's own files land under ~/.omp",
    file: "plugins/models/src/pi-files.ts",
    find: "    setAgentDir(`${nowhere}/agent`);\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: child processes inherit pico's PI_CONFIG_DIR",
    file: "plugins/models/src/pi-files.ts",
    find: "      if (value === undefined) delete Bun.env[name];\n",
    replace: "      if (value === undefined) void 0;\n",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: models_complete is offered to the model",
    file: "plugins/models/src/api.ts",
    find: 'expose: "never",\n      timeout: Duration.minutes(10),',
    replace: 'expose: "eager",\n      timeout: Duration.minutes(10),',
    catcher: { test: daemon, title: runs },
  },
  {
    id: "models: two choices for one session",
    file: "plugins/models/src/migrations/0001-choices.ts",
    find: "  session TEXT PRIMARY KEY,",
    replace: "  session TEXT NOT NULL,",
    catcher: { test: actions, title: keeps },
  },
  {
    id: "models: an overflow reads as a refusal",
    file: "plugins/models/src/model-error.ts",
    find: '  if (AIError.isContextOverflow(failure, contextWindow)) return { _tag: "Overflow", message };\n',
    replace: "",
    catcher: {
      test: guard,
      title: "anthropic-messages: a prompt over the context window is an overflow",
    },
  },
  {
    id: "models: a retry hint is dropped",
    file: "plugins/models/src/model-error.ts",
    find: '    : { _tag: "Transient", message, after };',
    replace: '    : { _tag: "Transient", message };',
    catcher: {
      test: guard,
      title: "openai-responses: a 429 waits as long as retry-after says, after one request",
    },
  },
  {
    id: "models: any wait counts as short",
    file: "plugins/models/src/model-error.ts",
    find: "  return Duration.isGreaterThan(wait, longestWait)",
    replace: "  return false",
    catcher: {
      test: guard,
      title:
        "anthropic-messages: a 429 that asks for more than a minute is refused, naming the wait",
    },
  },
  {
    id: "models: a name without a provider reads as a missing provider",
    file: "plugins/models/src/model-name.ts",
    find: "  if (match === null)\n",
    replace: "  if (match === null && Math.random() > 2)\n",
    catcher: {
      test: settings,
      title: "refuse any role, custom ones too, that names a model or effort the catalog lacks",
    },
  },
  {
    id: "models: a body pi-ai stops reading reads as a broken connection",
    file: "plugins/models/src/retry-guard.ts",
    find: "          chunk = await reader.read();\n        } catch (error) {",
    replace:
      "          chunk = await reader.read();\n          if (chunk.done) controller.close();\n          else controller.enqueue(chunk.value);\n          return;\n        } catch (error) {",
    catcher: {
      test: guard,
      title: "answers a reply whose connection stays open after its last event",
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
    id: "models: a refused encrypted reasoning replay reads as a transient failure",
    file: "plugins/models/src/retry-guard.ts",
    find: "  if (isOpenAIResponsesRefusedEncryptedReasoningError(error)) return undefined;\n",
    replace: "",
    catcher: {
      test: provider,
      title: "sends a request again without the encrypted reasoning the provider refused to replay",
    },
  },
  {
    id: "models: an unset role named like an Object property reads that property",
    file: "plugins/models/src/roles.ts",
    find: "(Object.hasOwn(roles, role) ? roles[role] : undefined)",
    replace: "roles[role]",
    catcher: {
      test: actions,
      title:
        "takes main's model for an unset role named toString, in models_complete and models_select",
    },
  },
  {
    id: "models: a Cursor model is supported",
    file: "plugins/models/src/unsupported.ts",
    find: '  "cursor-agent": unwatched("Cursor", "HTTP/2 connection"),\n',
    replace: "",
    catcher: { test: unsupported, title: "refuse cursor/claude-4-sonnet, naming why" },
  },
  {
    id: "models: a GitLab Duo agent model is supported",
    file: "plugins/models/src/unsupported.ts",
    find: '  "gitlab-duo-agent": unwatched("GitLab Duo", "WebSocket"),\n',
    replace: "",
    catcher: {
      test: unsupported,
      title: "refuse gitlab-duo-agent/claude_sonnet_4_6_vertex, naming why",
    },
  },
  {
    id: "models: an Antigravity CLI model is supported",
    file: "plugins/models/src/unsupported.ts",
    find: '  "antigravity-acp":\n',
    replace: '  "antigravity-acp-off":\n',
    catcher: { test: unsupported, title: "refuse antigravity-cli/claude-opus-5-5, naming why" },
  },
  {
    id: "models: a model pi-ai cannot chat with is supported",
    file: "plugins/models/src/unsupported.ts",
    find: "  if (!isBuiltinApi(api)) return",
    replace: "  if (Math.random() > 2) return",
    catcher: { test: unsupported, title: "refuse openai/text-embedding-3-large, naming why" },
  },
  {
    id: "models: a google-vertex model signed with Google's credentials is supported",
    file: "plugins/models/src/unsupported.ts",
    find: '  if (provider === "google-vertex" && api !== "google-vertex") return ambientGoogle;\n',
    replace: "",
    catcher: {
      test: unsupported,
      title: "refuse google-vertex/claude-fable-5@default, naming why",
    },
  },
  {
    id: "models: a provider with no supported model is registered",
    file: "plugins/models/src/catalog.ts",
    find: "  getBundledProviders().filter((provider) =>\n    getBundledModels(provider).some((model) => unsupportedBecause(model) === undefined),\n  );",
    replace: "  getBundledProviders();",
    catcher: {
      test: provider,
      title:
        "registers each catalog provider that has a model pi-ai can serve, and leaves the rest free",
    },
  },
  {
    id: "models: an unsupported model reads as supported",
    file: "plugins/models/src/catalog.ts",
    find: "  if (unsupported !== undefined) return",
    replace: "  if (Math.random() > 2) return",
    catcher: { test: settings, title: refuseSetting },
  },
  {
    id: "models: an explicit model is checked only by the handler",
    file: "plugins/models/src/api.ts",
    find: '    return typeof parsed === "string" ? parsed : undefined;',
    replace: "    return undefined;",
    catcher: {
      test: daemon,
      title:
        "refuses a model the catalog lacks as invalid input, in models_complete and models_select",
    },
  },
  {
    id: "models: omp's .env files stay in the daemon's environment",
    file: "plugins/models/src/process-env.ts",
    find: "  for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: a key from the environment is sent",
    file: "plugins/models/src/credentials.ts",
    find: "    const key = stored(resolved) ?? storedApiKey(storage, provider);",
    replace:
      '    const key = (typeof resolved === "object" ? resolved : undefined) ?? storedApiKey(storage, provider);',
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
    id: "models: a changed file closes the storage a call still uses",
    file: "plugins/models/src/credentials.ts",
    find: "      if (!snapshot.latest && snapshot.users === 0) snapshot.storage.close();",
    replace: "      if (!snapshot.latest) snapshot.storage.close();",
    catcher: {
      test: credentials,
      title: "stay open for a call that started before omp's file changed",
    },
  },
  {
    id: "models: a request follows a transient failure",
    file: "plugins/models/src/retry-guard.ts",
    find: "    if (seen !== undefined) {\n",
    replace: "    if (Math.random() > 2) {\n",
    catcher: { test: guard, title: "openai-codex-responses: a 503 is transient after one request" },
  },
  {
    id: "models: the first failure's wait is lost",
    file: "plugins/models/src/retry-guard.ts",
    find: "        ...(after === undefined ? {} : { after }),\n",
    replace: "",
    catcher: {
      test: guard,
      title:
        "openai-codex-responses: a 503 that a 401 would follow stays the call's failure, with its wait",
    },
  },
  {
    id: "models: pi-ai sleeps out the provider's wait before the guard refuses",
    file: "plugins/models/src/retry-guard.ts",
    find: '      for (const name of ["content-encoding", "content-length", ...waitHeaders])',
    replace: '      for (const name of ["content-encoding", "content-length"])',
    catcher: {
      test: guard,
      title:
        "openai-codex-responses: a 503 that a 401 would follow stays the call's failure, with its wait",
    },
  },
  {
    id: "models: a reply that fails for good reads as transient",
    file: "plugins/models/src/retry-guard.ts",
    find: "      if (error !== undefined) seen ??= { message: `the reply from ${host} failed: ${error}` };",
    replace:
      "      if (error !== undefined) stop({ message: `the reply from ${host} failed: ${error}` });",
    catcher: {
      test: guard,
      title:
        "anthropic-messages: a reply that fails mid-stream for good is rejected after one request",
    },
  },
  {
    id: "models: an echoed key reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: '    message: secrets.reduce((text, secret) => text.replaceAll(secret, "***"), error.message),',
    replace: "    message: error.message,",
    catcher: {
      test: provider,
      title:
        "anthropic-messages: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
    },
  },
  {
    id: "models: pi-ai's local file lines reach pico.db",
    file: "plugins/models/src/model-error.ts",
    find: "  const message = stripRawHttpRequestDiagnostics(failure.errorMessage ?? failure.stopReason);",
    replace: "  const message = failure.errorMessage ?? failure.stopReason;",
    catcher: {
      test: provider,
      title:
        "openai-responses: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
    },
  },
  {
    id: "models: a tool call in native replays without its fields",
    file: "plugins/models/src/native.ts",
    find: "    arguments: Schema.Record(Schema.String, Schema.Json),\n",
    replace: "",
    catcher: {
      test: provider,
      title:
        "replays a reply whose native holds a block that lacks the fields pi-ai reads from its parts alone",
    },
  },
  {
    id: "models: pi-ai writes omp's install id",
    file: "plugins/models/src/pi-files.ts",
    find: "    getInstallId();\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: pi-ai looks up Codex's version on npm",
    file: "plugins/models/src/pi-files.ts",
    find: '    Bun.env.NODE_ENV = "test";\n',
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: pi-ai's files follow $XDG_STATE_HOME into omp's directory",
    file: "plugins/models/src/pi-files.ts",
    find: '    for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete Bun.env[name];\n',
    replace: "",
    catcher: { test: daemon, title: egress },
  },
];
