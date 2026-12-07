const actions = "plugins/models/src/actions.test.ts";
const credentials = "plugins/models/src/credentials.test.ts";
const provider = "plugins/models/src/provider.test.ts";
const settings = "plugins/models/src/settings.test.ts";
const guard = "plugins/models/src/retry-guard.test.ts";
const daemon = "apps/daemon/src/models.test.ts";
const runs =
  "runs a session on main's model: the model calls an eager action and replies, and the next input replays the run with its signed thinking";
const egress =
  "contacts nothing but the model endpoint, and writes nothing under the home directory's .omp, through a run, models_complete on both APIs and a refused request; a plugin's own fetch shows the proxy that would see anything else";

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
    find: "  roles[role] ?? roles.main;",
    replace: "  roles.main;",
    catcher: { test: actions, title: smallSet },
  },
  {
    id: "models: an unset role is refused instead of resolving to main",
    file: "plugins/models/src/roles.ts",
    find: "  roles[role] ?? roles.main;",
    replace: "  roles[role] ?? `role ${role} has no model`;",
    catcher: { test: actions, title: smallUnset },
  },
  {
    id: "models: a provider outside the catalog reads as a missing model",
    file: "plugins/models/src/catalog.ts",
    find: "  if (!catalogProviders().includes(ref.provider))\n",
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
    find: "          const { storage, refreshes } = authStorage(yield* memoryCopy(fs, file, dir));",
    replace: "          const { storage, refreshes } = authStorage(new Database(file));",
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
    find: "          if (current?.stamp === stamp) return current;",
    replace: "          if (current !== undefined) return current;",
    catcher: {
      test: credentials,
      title: "reaches the next call when omp logs in after pico started",
    },
  },
  {
    id: "models: missing credentials get pi-ai's message",
    file: "plugins/models/src/call-model.ts",
    find: '      if (refusal === "NoCredentials")\n',
    replace: '      if (refusal === "NoCredentials" && Math.random() > 2)\n',
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file holds no credentials for it",
    },
  },
  {
    id: "models: a missing file goes unnoticed",
    file: "plugins/models/src/credentials.ts",
    find: "          if (stamp === undefined)\n",
    replace: "          if (stamp === undefined && Math.random() > 2)\n",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file is missing, and create no file",
    },
  },
  {
    id: "models: pi-ai retries a transient status itself",
    file: "plugins/models/src/retry-guard.ts",
    find: '    if (transientStatus(response.status)) headers.set("x-should-retry", "false");\n',
    replace: "",
    catcher: {
      test: guard,
      title: "anthropic-messages: a 500 is transient, in pi-ai's own words, after one request",
    },
  },
  {
    id: "models: pi-ai retries a broken connection itself",
    file: "plugins/models/src/retry-guard.ts",
    find: "    failure ??= message;\n    own.abort();\n",
    replace: "    failure ??= message;\n",
    catcher: {
      test: guard,
      title: "openai-responses: a refused connection is transient after one attempt",
    },
  },
  {
    id: "models: pi-ai retries a reply that failed mid-stream",
    file: "plugins/models/src/retry-guard.ts",
    find: "      if (error !== undefined) stop(",
    replace: "      if (error !== undefined && Math.random() > 2) stop(",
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
    find: "          stop(`the connection to ${from} closed before the reply ended: ${reason(error)}`);\n",
    replace: "",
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
    find: "  refreshDirsFromEnv();\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: child processes inherit pico's PI_CONFIG_DIR",
    file: "plugins/models/src/pi-files.ts",
    find: "  if (before === undefined) delete Bun.env.PI_CONFIG_DIR;\n",
    replace: "  if (before === undefined) void 0;\n",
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
    find: "              (refreshes.get(provider) ?? 0) > refreshesBefore",
    replace: "              (refreshes.get(provider) ?? 0) > 0",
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
];
