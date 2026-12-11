const actions = "plugins/models/src/actions.test.ts";
const credentials = "plugins/models/src/credentials.test.ts";
const provider = "plugins/models/src/provider.test.ts";
const settings = "plugins/models/src/settings.test.ts";
const daemon = "apps/daemon/src/models.test.ts";
const runs =
  "runs a session on main's model: the model calls an eager action and replies, and the next input replays the run with its signed thinking";
const egress =
  "contacts nothing but each api's model endpoint in production, writes nothing under the home directory or omp's directories, and leaves the daemon's environment as it was";
const unsupported = "plugins/models/src/unsupported.test.ts";
const refuseSetting =
  "refuse any role, custom ones too, that names a model or effort the catalog lacks";
const smallSet = "asks the model of role small when it is set, and main's model when it is not";
const smallUnset = "asks main's model for an unset small role, and answers which model it used";
const keeps = "is main's model when the session first loads, and stays when main changes";
const selects = "changes with models_select, which evicts the session";
const stored = "is the choice stored in models.db in the plugin's data dir";
const answers =
  "answers a anthropic-messages reply with its parts, the 4 usage numbers and native, offering only eager actions";
const signed = "replays a reply to the model that wrote it with its signed thinking";
const unsigned = "replays a reply a plugin edited, or another model wrote, without its signatures";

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
    id: "models: missing credentials get pi-ai's message",
    file: "plugins/models/src/call-model.ts",
    find: "        refusal === undefined\n",
    replace: "        refusal === undefined || Math.random() < 2\n",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file holds no credentials for it",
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
    file: "plugins/models/src/model-name.ts",
    find: '        text.includes("/") ? Effect.as(checked(text), text) : Effect.succeed(text),',
    replace: "        Effect.succeed(text),",
    catcher: {
      test: daemon,
      title:
        "refuses a model the catalog lacks as invalid input, in models_complete and models_select",
    },
  },
  {
    id: "models: omp's .env files stay in the daemon's environment",
    file: "plugins/models/src/pi.ts",
    find: "    for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: an echoed key reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: '      .reduce((text, secret) => text.replaceAll(secret, "***"), error.message)',
    replace: "      .reduce((text) => text, error.message)",
    catcher: {
      test: provider,
      title:
        "anthropic-messages: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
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
  {
    id: "models: a login token pi-ai sends reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: "        ...guard.secrets(),\n",
    replace: "",
    catcher: {
      test: provider,
      title: "keeps the login token pi-ai sends out of a failure that echoes it",
    },
  },
  {
    id: "models: a token pi-ai sent in the request body reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: '      .replace(jwt, "***"),',
    replace: "      ,",
    catcher: {
      test: provider,
      title: "keeps a token pi-ai fetched and sent in the request body out of a failure",
    },
  },
  {
    id: "models: an explicit model in an action resolves as a role",
    file: "plugins/models/src/roles.ts",
    find: '  text.includes("/") ? catalogRef(text) : Effect.succeed(roleModel(roles, text));',
    replace: "  Effect.succeed(roleModel(roles, text));",
    catcher: { test: actions, title: selects },
  },
  {
    id: "models: pi-ai writes under omp's directories and asks npm for Codex's version",
    file: "plugins/models/src/index.ts",
    find: "        yield* keepPiFilesOut(home).pipe(Effect.provide(BunFileSystem.layer));\n",
    replace: "",
    catcher: { test: daemon, title: egress },
  },
  {
    id: "models: a key the provider echoes JSON-escaped reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: "  return [secret, escaped, escaped.replaceAll",
    replace: "  return [secret, escaped.replaceAll",
    catcher: {
      test: provider,
      title: "anthropic-messages: keeps a key out of a failure that echoes it JSON-escaped",
    },
  },
  {
    id: "models: a key the provider echoes with its slashes escaped reaches pico.db",
    file: "plugins/models/src/call-model.ts",
    find: '  return [secret, escaped, escaped.replaceAll("/", "\\\\/")];',
    replace: "  return [secret, escaped];",
    catcher: {
      test: provider,
      title:
        "anthropic-messages: keeps a key out of a failure that echoes it JSON-escaped with its slashes escaped",
    },
  },
  {
    id: "models: a login the provider refused loses the status it answered",
    file: "plugins/models/src/call-model.ts",
    find: 'observed._tag === "Rejected" && observed.status !== undefined',
    replace: 'observed._tag === "Rejected" && observed.status === -1',
    catcher: {
      test: credentials,
      title:
        "fails a call whose login the provider refuses, and leaves the next call's failure its own",
    },
  },
  {
    id: "models: a result names the first call with its id",
    file: "plugins/models/src/request.ts",
    find: 'if (part.type === "call") actions.set(part.id, part.action);',
    replace:
      'if (part.type === "call" && !actions.has(part.id)) actions.set(part.id, part.action);',
    catcher: {
      test: provider,
      title: "names each result's action after the latest call with its id",
    },
  },
  {
    id: "models: models.db opens outside the plugin's data dir",
    file: "plugins/models/src/index.ts",
    find: "Sqlite.open(`${dir}/models.db`, migrations)",
    replace: "Sqlite.open(`${dir}/elsewhere/models.db`, migrations)",
    catcher: { test: actions, title: stored },
  },
];
