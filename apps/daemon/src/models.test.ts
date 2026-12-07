import { describe, expect, it } from "@effect/vitest";
import * as Effect from "effect/Effect";
import * as Schema from "effect/Schema";
import { AuthStorage } from "@oh-my-pi/pi-ai/auth-storage";
import { SessionId } from "@pico/plugin-api";
import { connect } from "@pico/protocol";
import { type Block, fakeModel } from "../test/fake-model.ts";
import { daemonFileOf, homeWith, spawned, until } from "../test/daemon-process.ts";
import { entriesOf, type Stored } from "../test/script-runs.ts";

const copilotKey = "tid=fake;exp=9999999999;proxy-ep=proxy.individual.githubcopilot.com";
const opus = "github-copilot/claude-opus-5.5#high";
const luna = "github-copilot/gpt-6-luna";

const authFile = (home: string, others: ReadonlyArray<string> = []) =>
  Effect.promise(async () => {
    const file = `${home}/omp-agent.db`;
    const auth = await AuthStorage.create(file, { copilotBillingProbe: false });
    await auth.credentials.set("github-copilot", { type: "api_key", key: copilotKey });
    for (const provider of others)
      if (provider !== "github-copilot")
        await auth.credentials.set(provider, { type: "api_key", key: `${provider}-key-1` });
    auth.close();
    return file;
  });

// One model of each api pico/models supports, as in plugins/models' one-request tests.
const everyApi = [
  ["anthropic-messages", { provider: "github-copilot", model: "claude-opus-5.5" }],
  ["openai-responses", { provider: "github-copilot", model: "gpt-6-luna" }],
  ["openai-completions", { provider: "deepseek", model: "deepseek-v4-flash" }],
  ["openai-codex-responses", { provider: "openai-codex", model: "gpt-5.6-luna" }],
  ["azure-openai-responses", { provider: "azure", model: "codex-mini" }],
  [
    "bedrock-converse-stream",
    { provider: "amazon-bedrock", model: "anthropic.claude-3-5-haiku-20241022-v1:0" },
  ],
  ["google-generative-ai", { provider: "google", model: "gemini-2.5-flash" }],
  ["google-vertex", { provider: "google-vertex", model: "gemini-3-flash-preview" }],
  ["ollama-chat", { provider: "ollama-cloud", model: "beam" }],
  ["openrouter", { provider: "openrouter", model: "aion-labs/aion-2.0" }],
  ["devin-agent", { provider: "devin", model: "swe-1-6" }],
] as const;

// Every path under the directory with its size and modification time.
const treeOf = (dir: string) =>
  Effect.promise(async () => {
    const paths = [...new Bun.Glob("**/*").scanSync({ cwd: dir, dot: true, onlyFiles: false })];
    const entries = await Promise.all(
      paths.sort().map(async (path) => {
        const stat = await Bun.file(`${dir}/${path}`).stat();
        return [path, stat.size, stat.mtimeMs] as const;
      }),
    );
    return entries;
  });

const tomlOf = (auth: string, roles: Readonly<Record<string, string>>) =>
  [
    '[plugins."pico/models"]',
    `authFile = "${auth}"`,
    "",
    '[plugins."pico/models".roles]',
    ...Object.entries(roles).map(([role, model]) => `${role} = "${model}"`),
    "",
  ].join("\n");

const booted = (home: string, url: string, env: Readonly<Record<string, string>> = {}) =>
  Effect.gen(function* () {
    const daemon = yield* spawned("fakeModels", ["--home", home], {
      PICO_TEST_MODEL_URL: url,
      ...env,
    });
    yield* daemon.ready;
    const client = yield* connect(yield* daemonFileOf(home));
    const call = (action: string, input: Schema.Json, session?: SessionId) =>
      client.Call({ action, input, ...(session === undefined ? {} : { session }) });
    return { daemon, call };
  });

const sessionOf = (outcome: unknown): SessionId =>
  Schema.decodeUnknownSync(Schema.Struct({ output: Schema.Struct({ session: SessionId }) }))(
    outcome,
  ).output.session;

const modelsStatus = (outcome: unknown): unknown =>
  Schema.decodeUnknownSync(
    Schema.Struct({
      output: Schema.Struct({
        plugins: Schema.Array(
          Schema.Struct({ id: Schema.optionalKey(Schema.String), status: Schema.Unknown }),
        ),
      }),
    }),
  )(outcome).output.plugins.find(({ id }) => id === "pico/models")?.status;

const toolsOf = (body: unknown) =>
  Schema.decodeUnknownSync(
    Schema.Struct({ tools: Schema.Array(Schema.Struct({ name: Schema.String })) }),
  )(body).tools.map(({ name }) => name);

const modelOf = (body: unknown) =>
  Schema.decodeUnknownSync(Schema.Struct({ model: Schema.String }))(body).model;

const textOf = (body: unknown) => JSON.stringify(body);

const runsEnded = (home: string, session: string, runs: number) =>
  until(
    Effect.sync(
      () => entriesOf(home, session).filter(({ kind }) => kind === "run-end").length >= runs,
    ),
    `run ${runs} of ${session} to end`,
    "40 seconds",
  );

// Records the first line of each connection, such as CONNECT api.github.com:443, and refuses it.
const recordingProxy = Effect.acquireRelease(
  Effect.sync(() => {
    const lines: Array<string> = [];
    const server = Bun.listen({
      hostname: "127.0.0.1",
      port: 0,
      socket: {
        data(socket, data) {
          lines.push(new TextDecoder().decode(data).split("\r\n")[0] ?? "");
          socket.end("HTTP/1.1 502 Bad Gateway\r\ncontent-length: 0\r\n\r\n");
        },
      },
    });
    return { server, lines };
  }),
  ({ server }) => Effect.sync(() => server.stop(true)),
).pipe(
  Effect.map(({ server, lines }) => ({ port: server.port, lines: lines as ReadonlyArray<string> })),
);

const kinds = (entries: ReadonlyArray<Stored>) => entries.map(({ kind }) => kind);

const callThenText: ReadonlyArray<ReadonlyArray<Block>> = [
  [
    { type: "thinking", text: "plan", signature: "sig-1" },
    { type: "call", id: "call_1", name: "chat_echo", input: { value: 1 } },
  ],
  [{ type: "text", text: "Echoed 1." }],
];

describe("pico/models in a daemon", () => {
  it.live(
    "runs a session on main's model: the model calls an eager action and replies, and the next input replays the run with its signed thinking",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([...callThenText, [{ type: "text", text: "Again." }]]);
        const home = yield* homeWith(["chat"]);
        const auth = yield* authFile(home);
        yield* Effect.promise(() =>
          Bun.write(`${home}/user/pico.toml`, tomlOf(auth, { main: opus })),
        );
        const { call } = yield* booted(home, fake.url);
        const session = sessionOf(yield* call("chat_start", { text: "Echo 1." }));
        yield* runsEnded(home, session, 1);
        const first = entriesOf(home, session);
        expect(kinds(first)).toStrictEqual([
          "input",
          "run-start",
          "model-result",
          "action-result",
          "model-result",
          "run-end",
        ]);
        expect(first[2]?.data).toMatchObject({
          _tag: "Reply",
          model: { provider: "github-copilot", model: "claude-opus-5.5", effort: "high" },
          content: [
            { type: "thinking", text: "plan" },
            { type: "call", id: "call_1", action: "chat_echo", input: { value: 1 } },
          ],
          usage: { input: 10, output: 7, cacheRead: 90, cacheWrite: 5 },
          native: { stopReason: "toolUse" },
        });
        expect(first[3]?.data).toStrictEqual({
          _tag: "Direct",
          call: "call_1",
          outcome: { _tag: "Success", output: 1 },
        });
        expect(first[5]?.data).toStrictEqual({ _tag: "Done" });
        expect(fake.seen.map(({ body }) => toolsOf(body))).toStrictEqual([
          ["chat_echo"],
          ["chat_echo"],
        ]);

        yield* call("chat_send", { session, text: "Again." });
        yield* runsEnded(home, session, 2);
        const replayed = textOf(fake.seen[2]?.body);
        expect(replayed).toContain('{"type":"thinking","thinking":"plan","signature":"sig-1"}');
        expect(replayed).toContain('"tool_use_id":"call_1"');
        expect(kinds(entriesOf(home, session)).at(-1)).toBe("run-end");
      }),
    60_000,
  );

  it.live(
    "keeps a session's model when main changes and the daemon restarts, and gives a new session the new main",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([[{ type: "text", text: "Hello." }]]);
        const home = yield* homeWith(["chat"]);
        const auth = yield* authFile(home);
        yield* Effect.promise(() =>
          Bun.write(`${home}/user/pico.toml`, tomlOf(auth, { main: opus })),
        );
        const before = yield* booted(home, fake.url);
        const session = sessionOf(yield* before.call("chat_start", { text: "Hi." }));
        yield* runsEnded(home, session, 1);
        before.daemon.kill("SIGTERM");
        yield* before.daemon.exited;

        yield* Effect.promise(() =>
          Bun.write(`${home}/user/pico.toml`, tomlOf(auth, { main: luna })),
        );
        const after = yield* booted(home, fake.url);
        yield* after.call("chat_send", { session, text: "Hi again." });
        yield* runsEnded(home, session, 2);
        const fresh = sessionOf(yield* after.call("chat_start", { text: "Hi." }));
        yield* runsEnded(home, fresh, 1);
        expect(fake.seen.map(({ path, body }) => [path, modelOf(body)])).toStrictEqual([
          ["/v1/messages", "claude-opus-5.5"],
          ["/v1/messages", "claude-opus-5.5"],
          ["/responses", "gpt-6-luna"],
        ]);
      }),
    60_000,
  );

  it.live(
    "is off without main or with a role the catalog lacks, naming the setting, and then a run fails with no model",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const reasonOf = (home: string, roles: Readonly<Record<string, string>>) =>
          Effect.gen(function* () {
            const auth = yield* authFile(home);
            yield* Effect.promise(() => Bun.write(`${home}/user/pico.toml`, tomlOf(auth, roles)));
            const { daemon, call } = yield* booted(home, fake.url);
            const status = modelsStatus(yield* call("plugins_list", {}));
            return { daemon, call, status };
          });

        const unset = yield* reasonOf(yield* homeWith(["chat"]), { small: luna });
        expect(unset.status).toStrictEqual({
          _tag: "Off",
          reason: {
            _tag: "BadSettings",
            message:
              'role main has no model; set main = "<provider>/<model>#<effort>" in [plugins."pico/models".roles]\n  at ["roles"]["main"]',
          },
        });
        const home = yield* homeWith(["chat"]);
        const reviewer = yield* reasonOf(home, {
          main: opus,
          reviewer: "github-copilot/no-such-model",
        });
        expect(reviewer.status).toStrictEqual({
          _tag: "Off",
          reason: {
            _tag: "BadSettings",
            message:
              'the model catalog has no github-copilot/no-such-model\n  at ["roles"]["reviewer"]',
          },
        });
        const session = sessionOf(yield* reviewer.call("chat_start", { text: "Hi." }));
        yield* runsEnded(home, session, 1);
        expect(entriesOf(home, session).at(-1)?.data).toStrictEqual({
          _tag: "Failed",
          error: "no model selected",
        });
        const effort = yield* reasonOf(yield* homeWith(["chat"]), { main: `${luna}#ultra` });
        expect(effort.status).toMatchObject({
          reason: {
            message:
              'effort ultra is not supported by github-copilot/gpt-6-luna; supported efforts: low, medium, high, xhigh, max\n  at ["roles"]["main"]',
          },
        });
        expect(fake.seen).toStrictEqual([]);
      }),
    60_000,
  );

  it.live(
    "contacts nothing but each api's model endpoint in production, writes nothing under the home directory or omp's directories, and leaves the daemon's environment as it was",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([
          ...callThenText,
          { status: 400, body: '{"error":{"type":"invalid_request_error","message":"bad field"}}' },
        ]);
        const proxy = yield* recordingProxy;
        const home = yield* homeWith(["chat"]);
        const userHome = `${home}/user-home`;
        yield* Effect.promise(async () => {
          for (const dir of [".omp/agent", ".omp/omp", ".local/state/omp", ".cache/omp"])
            await Bun.$`mkdir -p ${userHome}/${dir}`.quiet();
          await Bun.write(`${userHome}/.env`, "PICO_HOME_DOTENV=from-home\n");
          await Bun.write(`${userHome}/.omp/agent/.env`, "PICO_OMP_DOTENV=from-omp\n");
        });
        const auth = yield* authFile(
          home,
          everyApi.map(([, ref]) => ref.provider),
        );
        yield* Effect.promise(() =>
          Bun.write(`${home}/user/pico.toml`, tomlOf(auth, { main: opus, small: luna })),
        );
        const before = yield* treeOf(userHome);
        const proxied = `http://127.0.0.1:${proxy.port}`;
        const { call } = yield* booted(home, fake.url, {
          HOME: userHome,
          NODE_ENV: "production",
          XDG_STATE_HOME: `${userHome}/.omp`,
          XDG_DATA_HOME: `${userHome}/.local/state`,
          XDG_CACHE_HOME: `${userHome}/.cache`,
          // Bun itself caches transpiled files under $XDG_CACHE_HOME/bun.
          BUN_RUNTIME_TRANSPILER_CACHE_PATH: "0",
          AZURE_OPENAI_BASE_URL: "https://pico-test.openai.azure.com/openai/v1",
          HTTP_PROXY: proxied,
          HTTPS_PROXY: proxied,
          ALL_PROXY: proxied,
          http_proxy: proxied,
          https_proxy: proxied,
          all_proxy: proxied,
          NO_PROXY: "127.0.0.1",
          no_proxy: "127.0.0.1",
        });
        const session = sessionOf(yield* call("chat_start", { text: "Echo 1." }));
        yield* runsEnded(home, session, 1);
        for (const [, ref] of everyApi) {
          const refused = yield* call("models_complete", {
            model: `${ref.provider}/${ref.model}`,
            prompt: "Title this.",
          });
          expect(refused).toMatchObject({ _tag: "Failure", code: "failed" });
          expect(textOf(refused)).not.toContain("raw-http-request");
        }
        expect(yield* call("chat_fetch", { url: "https://egress-check.invalid/" })).toMatchObject({
          _tag: "Success",
        });
        expect(proxy.lines).toStrictEqual(["CONNECT egress-check.invalid:443 HTTP/1.1"]);
        expect(fake.seen.length).toBe(2 + everyApi.length);
        expect(yield* treeOf(userHome)).toStrictEqual(before);
        for (const [name, value] of [
          ["PICO_HOME_DOTENV", null],
          ["PICO_OMP_DOTENV", null],
          ["PI_CONFIG_DIR", null],
          ["PI_CODING_AGENT_DIR", null],
          ["NODE_ENV", "production"],
          ["XDG_STATE_HOME", `${userHome}/.omp`],
        ] as const)
          expect(yield* call("chat_env", { name })).toStrictEqual({
            _tag: "Success",
            output: value,
          });
      }),
    60_000,
  );

  it.live(
    "refuses a model the catalog lacks as invalid input, in models_complete and models_select",
    () =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        fake.answer([[{ type: "text", text: "Hello." }]]);
        const home = yield* homeWith(["chat"]);
        const auth = yield* authFile(home);
        yield* Effect.promise(() =>
          Bun.write(`${home}/user/pico.toml`, tomlOf(auth, { main: opus })),
        );
        const { call } = yield* booted(home, fake.url);
        const session = sessionOf(yield* call("chat_start", { text: "Hi." }));
        yield* runsEnded(home, session, 1);
        const model = "github-copilot/no-such-model";
        for (const refused of [
          yield* call("models_complete", { model, prompt: "Hi." }),
          yield* call("models_select", { model }, session),
        ]) {
          expect(refused).toMatchObject({ _tag: "Failure", code: "invalid" });
          expect(textOf(refused)).toContain(`the model catalog has no ${model}`);
        }
        expect(fake.seen.length).toBe(1);
      }),
    60_000,
  );
}, 120_000);
