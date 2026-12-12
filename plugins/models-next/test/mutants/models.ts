const replyTest = "plugins/models-next/src/reply.test.ts";
const provider = "plugins/models-next/src/provider.test.ts";
const credentials = "plugins/models-next/src/credentials.test.ts";
const settings = "plugins/models-next/src/settings.test.ts";
const modelName = "plugins/models-next/src/model-name.test.ts";
const unsupported = "plugins/models-next/src/unsupported.test.ts";
const environment = "plugins/models-next/src/environment.test.ts";
const ownProcess = "plugins/models-next/src/own-process.test.ts";
const answers =
  "answers a anthropic-messages reply with its parts, the 4 usage numbers and native, offering every tool given";
const signed = "replays a reply to the model that wrote it with its signed thinking";
const unsigned = "replays a reply a plugin edited, or another model wrote, without its signatures";
const refused =
  "refuses a role, a model the catalog lacks, an unsupported model and an effort the model does not list, naming why";
const invalidModel =
  "refuses as invalid input, before any request or credential read, a model the catalog lacks or pico/models does not support, or an effort the model does not list";
const invalidTool =
  "refuses as invalid input, before any request, a tool name with a character providers refuse, a digit or - first, or more than 64 characters";
const failures =
  "answers a provider's failure as an Error on the model, after one request: a 429 transient with its wait, a 400 rejected with its status, a prompt too long an overflow";
const isolated =
  "writes no file under HOME, its XDG directories or the working directory, contacts nothing but the model endpoint, and leaves its environment as it was, while it loads and sends";
const badCall = (what: string) =>
  `answers a reply whose call has ${what} as Rejected, naming the call, and sends it once`;
const badNative = (what: string) =>
  `replays a reply whose native holds ${what} from its parts alone`;
const egress =
  "leaves the process environment as it was, though omp's .env files set variables, and writes no file under omp's directory or the working directory, while it loads and sends";

export default [
  {
    id: "models-next: a tool name is not checked",
    file: "plugins/models-next/src/tool.ts",
    find: "  Schema.isPattern(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/u, {",
    replace: "  Schema.isPattern(/^/u, {",
    catcher: { test: replyTest, title: invalidTool },
  },
  {
    id: "models-next: a tool name may start with a digit or -",
    file: "plugins/models-next/src/tool.ts",
    find: "  Schema.isPattern(/^[a-zA-Z_][a-zA-Z0-9_-]{0,63}$/u, {",
    replace: "  Schema.isPattern(/^[a-zA-Z0-9_-][a-zA-Z0-9_-]{0,63}$/u, {",
    catcher: { test: replyTest, title: invalidTool },
  },
  {
    id: "models-next: a model the catalog lacks answers Error instead of invalid input",
    file: "plugins/models-next/src/api.ts",
    find: "        model: CatalogModelRef,",
    replace: "        model: ModelRef,",
    also: [
      {
        find: 'import { CatalogModelRef } from "./model-name.ts";',
        replace: 'import { ModelRef } from "./model.ts";',
      },
      {
        file: "plugins/models-next/src/index.ts",
        find: '                if (typeof target === "string") return yield* ActionFailed.failed(target);',
        replace:
          '                if (typeof target === "string")\n                  return { _tag: "Error", model, error: { _tag: "Rejected", message: target } } as const;',
      },
    ],
    catcher: { test: replyTest, title: invalidModel },
  },
  {
    id: "models-next: a model's effort is not sent",
    file: "plugins/models-next/src/call-model.ts",
    find: "          ...(reasoning === undefined ? {} : { reasoning }),\n",
    replace: "",
    catcher: {
      test: replyTest,
      title: "sends a model's effort as its reasoning effort, and none without one",
    },
  },
  {
    id: "models-next: cacheKey does not reach the provider",
    file: "plugins/models-next/src/call-model.ts",
    find: "          ...(cacheKey === undefined ? {} : { sessionId: cacheKey }),\n          ...(reasoning",
    replace: "          ...(reasoning",
    catcher: {
      test: replyTest,
      title:
        "sends cacheKey as the OpenAI prompt cache key, and without it the key pi-ai makes up for each request",
    },
  },
  {
    id: "models-next: a call's transient wait is lost",
    file: "plugins/models-next/src/model.ts",
    find: "    after: Schema.optionalKey(Schema.Finite),\n",
    replace: "",
    catcher: { test: replyTest, title: failures },
  },
  {
    id: "models-next: a reply holds no thinking",
    file: "plugins/models-next/src/content.ts",
    find: "export const ReplyPart = Schema.Union([Text, Thinking, CallPart]);",
    replace: "export const ReplyPart = Schema.Union([Text, CallPart]);",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models-next: an assistant message takes no native",
    file: "plugins/models-next/src/message.ts",
    find: "    native: Schema.optionalKey(Schema.Json),\n",
    replace: "",
    catcher: { test: provider, title: signed },
  },
  {
    id: "models-next: only the first tool is sent",
    file: "plugins/models-next/src/request.ts",
    find: "  tools: request.tools.map(toolOf),",
    replace: "  tools: request.tools.slice(0, 1).map(toolOf),",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models-next: a result names the first call with its id",
    file: "plugins/models-next/src/request.ts",
    find: 'if (part.type === "call") names.set(part.id, part.name);',
    replace: 'if (part.type === "call" && !names.has(part.id)) names.set(part.id, part.name);',
    catcher: {
      test: provider,
      title: "names each result's tool after the latest call with its id",
    },
  },
  {
    id: "models-next: settings take roles",
    file: "plugins/models-next/src/settings.ts",
    find: "Schema.Struct({ authFile: Schema.optionalKey(Schema.String) })",
    replace:
      "Schema.Struct({ authFile: Schema.optionalKey(Schema.String), roles: Schema.optionalKey(Schema.Unknown) })",
    catcher: { test: settings, title: "take authFile alone, and refuse roles" },
  },
  {
    id: "models-next: omp's agent.db is looked for outside its agent directory",
    file: "plugins/models-next/src/index.ts",
    find: "/.omp/agent/agent.db`",
    replace: "/.omp/agent.db`",
    catcher: {
      test: settings,
      title: "read omp's agent.db under HOME when authFile is not set, and authFile when it is",
    },
  },
  {
    id: "models-next: setup leaves a copy of omp's logins a crash left",
    file: "plugins/models-next/src/index.ts",
    find: "        yield* Effect.flatMap(FileSystem.FileSystem, (fs) => ownDir(fs, copies)).pipe(",
    replace: "        yield* Effect.flatMap(FileSystem.FileSystem, () => Effect.void).pipe(",
    catcher: {
      test: credentials,
      title: "leave no copy of omp's logins in pico's data dir, also one a crash left there",
    },
  },
  {
    id: "models-next: a reply keeps no native",
    file: "plugins/models-next/src/reply.ts",
    find: "  native: nativeOf(message),\n",
    replace: "",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models-next: cache writes are dropped",
    file: "plugins/models-next/src/reply.ts",
    find: "    cacheWrite: message.usage.cacheWrite,",
    replace: "    cacheWrite: 0,",
    catcher: { test: provider, title: answers },
  },
  {
    id: "models-next: a reply cut by the output limit reads as ended",
    file: "plugins/models-next/src/reply.ts",
    find: '  stop: message.stopReason === "length" ? "length" : "end",',
    replace: '  stop: "end",',
    catcher: { test: provider, title: "answers a reply the output limit cut with stop length" },
  },
  {
    id: "models-next: a call to a tool no tool can be named answers a reply",
    file: "plugins/models-next/src/native.ts",
    find: "    if (!isToolName(block.name))\n",
    replace: "    if (false)\n",
    catcher: { test: replyTest, title: badCall("a tool name no tool can have") },
  },
  {
    id: "models-next: a call without an id answers a reply",
    file: "plugins/models-next/src/native.ts",
    find: "    if (!isToolCallId(block.id)) return",
    replace: "    if (false) return",
    catcher: { test: replyTest, title: badCall("no call id") },
  },
  {
    id: "models-next: a reply with a call no caller can run is rejected without naming it",
    file: "plugins/models-next/src/call-model.ts",
    find: "          ? rejected(content)\n",
    replace: '          ? rejected("")\n',
    catcher: { test: replyTest, title: badCall("a tool name no tool can have") },
  },
  {
    id: "models-next: a native call no tool can be named replays its signatures",
    file: "plugins/models-next/src/native.ts",
    find: "    name: ToolName,\n",
    replace: "    name: Schema.String,\n",
    catcher: { test: provider, title: badNative("a call no tool can have") },
  },
  {
    id: "models-next: a native call without an id replays its signatures",
    file: "plugins/models-next/src/native.ts",
    find: "    id: ToolCallId,\n",
    replace: "    id: Schema.String,\n",
    catcher: { test: provider, title: badNative("a call without an id") },
  },
  {
    id: "models-next: a call's input that is not an object replays as {}",
    file: "plugins/models-next/src/native.ts",
    find: "const toolArguments = (input: Schema.Json) => input as Record<string, unknown>;",
    replace: "const toolArguments = (_input: Schema.Json) => ({});",
    catcher: {
      test: provider,
      title: "replays a call's input as it was given, though the input is not an object",
    },
  },
  {
    id: "models-next: a native call whose input is not an object drops the native",
    file: "plugins/models-next/src/native.ts",
    find: "    arguments: Schema.Json,\n",
    replace: "    arguments: Schema.Record(Schema.String, Schema.Json),\n",
    catcher: {
      test: provider,
      title:
        "replays its own reply with signed thinking whole, though a call's input is not an object",
    },
  },
  {
    id: "models-next: replay drops native",
    file: "plugins/models-next/src/native.ts",
    find: "  if (Option.isNone(native)) return plain;",
    replace: "  return plain;",
    catcher: { test: provider, title: signed },
  },
  {
    id: "models-next: an edited reply replays its native whole",
    file: "plugins/models-next/src/native.ts",
    find: "  return Equal.equals(partsOf(signed.content), message.parts)",
    replace: "  return true",
    catcher: { test: provider, title: unsigned },
  },
  {
    id: "models-next: another model's reply replays with its native",
    file: "plugins/models-next/src/native.ts",
    find: "  const native = sameModel ? decodeNative(message.native) : Option.none();",
    replace: "  const native = decodeNative(message.native);",
    catcher: { test: provider, title: unsigned },
  },
  {
    id: "models-next: a tool call in native replays without its fields",
    file: "plugins/models-next/src/native.ts",
    find: "    arguments: Schema.Json,\n",
    replace: "",
    catcher: {
      test: provider,
      title:
        "replays a reply whose native holds a block that lacks the fields pi-ai reads from its parts alone",
    },
  },
  {
    id: "models-next: missing credentials get pi-ai's message",
    file: "plugins/models-next/src/call-model.ts",
    find: "        refusal === undefined\n",
    replace: "        refusal === undefined || Math.random() < 2\n",
    catcher: {
      test: credentials,
      title:
        "fail a call naming the file and the provider when the file holds no credentials for it",
    },
  },
  {
    id: "models-next: an echoed key reaches the caller",
    file: "plugins/models-next/src/call-model.ts",
    find: '      .reduce((text, secret) => text.replaceAll(secret, "***"), error.message)',
    replace: "      .reduce((text) => text, error.message)",
    catcher: {
      test: provider,
      title:
        "anthropic-messages: keeps the key it sent out of a failure that echoes it, and drops pi-ai's local file lines",
    },
  },
  {
    id: "models-next: a login token pi-ai sends reaches the caller",
    file: "plugins/models-next/src/call-model.ts",
    find: "        ...guard.secrets(),\n",
    replace: "",
    catcher: {
      test: provider,
      title: "keeps the login token pi-ai sends out of a failure that echoes it",
    },
  },
  {
    id: "models-next: a token pi-ai sent in the request body reaches the caller",
    file: "plugins/models-next/src/call-model.ts",
    find: '      .replace(jwt, "***"),',
    replace: "      ,",
    catcher: {
      test: provider,
      title: "keeps a token pi-ai fetched and sent in the request body out of a failure",
    },
  },
  {
    id: "models-next: a key the provider echoes JSON-escaped reaches the caller",
    file: "plugins/models-next/src/call-model.ts",
    find: "  return [secret, escaped, escaped.replaceAll",
    replace: "  return [secret, escaped.replaceAll",
    catcher: {
      test: provider,
      title: "anthropic-messages: keeps a key out of a failure that echoes it JSON-escaped",
    },
  },
  {
    id: "models-next: a key the provider echoes with its slashes escaped reaches the caller",
    file: "plugins/models-next/src/call-model.ts",
    find: '  return [secret, escaped, escaped.replaceAll("/", "\\\\/")];',
    replace: "  return [secret, escaped];",
    catcher: {
      test: provider,
      title:
        "anthropic-messages: keeps a key out of a failure that echoes it JSON-escaped with its slashes escaped",
    },
  },
  {
    id: "models-next: a login the provider refused loses the status it answered",
    file: "plugins/models-next/src/call-model.ts",
    find: 'observed._tag === "Rejected" && observed.status !== undefined',
    replace: 'observed._tag === "Rejected" && observed.status === -1',
    catcher: {
      test: credentials,
      title:
        "fails a call whose login the provider refuses, and leaves the next call's failure its own",
    },
  },
  {
    id: "models-next: a provider outside the catalog reads as a missing model",
    file: "plugins/models-next/src/catalog.ts",
    find: "  if (!getBundledProviders().includes(ref.provider))\n",
    replace: "  if (Math.random() > 2)\n",
    catcher: { test: modelName, title: refused },
  },
  {
    id: "models-next: any effort passes",
    file: "plugins/models-next/src/catalog.ts",
    find: "  return efforts.some((each) => each === ref.effort)",
    replace: "  return true",
    catcher: { test: replyTest, title: invalidModel },
  },
  {
    id: "models-next: an unsupported model reads as supported",
    file: "plugins/models-next/src/catalog.ts",
    find: "  if (unsupported !== undefined) return",
    replace: "  if (Math.random() > 2) return",
    catcher: { test: modelName, title: refused },
  },
  {
    id: "models-next: a name without a provider reads as a missing provider",
    file: "plugins/models-next/src/model-name.ts",
    find: "  if (match === null)\n",
    replace: "  if (match === null && Math.random() > 2)\n",
    catcher: { test: modelName, title: refused },
  },
  {
    id: "models-next: a model name encodes without its effort",
    file: "plugins/models-next/src/model-name.ts",
    find: '  `${provider}/${model}${effort === undefined ? "" : `#${effort}`}`;',
    replace: "  `${provider}/${model}`;",
    catcher: { test: modelName, title: "encodes a model back to its text" },
  },
  {
    id: "models-next: a Cursor model is supported",
    file: "plugins/models-next/src/unsupported.ts",
    find: '  "cursor-agent": unwatched("Cursor", "HTTP/2 connection"),\n',
    replace: "",
    catcher: { test: unsupported, title: "refuse cursor/claude-4-sonnet, naming why" },
  },
  {
    id: "models-next: a GitLab Duo agent model is supported",
    file: "plugins/models-next/src/unsupported.ts",
    find: '  "gitlab-duo-agent": unwatched("GitLab Duo", "WebSocket"),\n',
    replace: "",
    catcher: {
      test: unsupported,
      title: "refuse gitlab-duo-agent/claude_sonnet_4_6_vertex, naming why",
    },
  },
  {
    id: "models-next: an Antigravity CLI model is supported",
    file: "plugins/models-next/src/unsupported.ts",
    find: '  "antigravity-acp":\n',
    replace: '  "antigravity-acp-off":\n',
    catcher: { test: unsupported, title: "refuse antigravity-cli/claude-opus-5-5, naming why" },
  },
  {
    id: "models-next: a model pi-ai cannot chat with is supported",
    file: "plugins/models-next/src/unsupported.ts",
    find: "  if (!isBuiltinApi(api)) return",
    replace: "  if (Math.random() > 2) return",
    catcher: { test: unsupported, title: "refuse openai/text-embedding-3-large, naming why" },
  },
  {
    id: "models-next: a google-vertex model signed with Google's credentials is supported",
    file: "plugins/models-next/src/unsupported.ts",
    find: '  if (provider === "google-vertex" && api !== "google-vertex") return ambientGoogle;\n',
    replace: "",
    catcher: {
      test: unsupported,
      title: "refuse google-vertex/claude-fable-5@default, naming why",
    },
  },
  {
    id: "models-next: omp's .env files stay in the process environment",
    file: "plugins/models-next/src/pi.ts",
    find: "    for (const name of Object.keys(Bun.env)) if (!Object.hasOwn(before, name)) delete Bun.env[name];\n",
    replace: "",
    catcher: { test: environment, title: egress },
  },
  {
    id: "models-next: child processes inherit pico's PI_CONFIG_DIR",
    file: "plugins/models-next/src/pi-files.ts",
    find: "      if (value === undefined) delete Bun.env[name];\n",
    replace: "      if (value === undefined) void 0;\n",
    catcher: { test: environment, title: egress },
  },
  {
    id: "models-next: pi-ai writes omp's install id",
    file: "plugins/models-next/src/pi-files.ts",
    find: "    getInstallId();\n",
    replace: "",
    catcher: { test: environment, title: egress },
  },
  {
    id: "models-next: pi-ai writes under omp's directories and asks npm for Codex's version",
    file: "plugins/models-next/src/index.ts",
    find: "          yield* keepPiFilesOut(home);\n",
    replace: "",
    catcher: { test: environment, title: egress },
  },
  {
    id: "models-next: pi-ai's own files land under ~/.omp",
    file: "plugins/models-next/src/pi-files.ts",
    find: "    setAgentDir(`${nowhere}/agent`);\n",
    replace: "",
    catcher: { test: ownProcess, title: isolated },
  },
  {
    id: "models-next: pi-ai looks up Codex's version on npm",
    file: "plugins/models-next/src/pi-files.ts",
    find: '    Bun.env.NODE_ENV = "test";\n',
    replace: "",
    catcher: { test: ownProcess, title: isolated },
  },
  {
    id: "models-next: pi-ai's files follow $XDG_STATE_HOME into omp's directory",
    file: "plugins/models-next/src/pi-files.ts",
    find: '    for (const name of ["XDG_DATA_HOME", "XDG_STATE_HOME", "XDG_CACHE_HOME"]) delete Bun.env[name];\n',
    replace: "",
    catcher: { test: ownProcess, title: isolated },
  },
];
