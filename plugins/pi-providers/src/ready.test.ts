import { describe, expect, it, vi } from "@effect/vitest";
import { Database } from "bun:sqlite";
import * as Effect from "effect/Effect";
import { AuthStorage, type OAuthCredential } from "@oh-my-pi/pi-ai/auth-storage";
import { authPolicyFor } from "@oh-my-pi/pi-catalog/compat/auth";
import type { ModelRef } from "@usepico/models/api";
import { fakeModel, reply, status } from "../test/fake-model.ts";
import { authFile, copilotKey, heldOpen, startModels, tempDir, user } from "../test/models.ts";

const opus: ModelRef = { provider: "github-copilot", model: "claude-opus-5.5" };
const fable: ModelRef = { provider: "anthropic", model: "claude-fable-5" };
const gpt5: ModelRef = { provider: "openai", model: "gpt-5" };

const now = 1_800_000_000_000;
const year2100 = 4_102_444_800_000;

// pi-ai reads the time from Date, not from Effect's Clock.
const at = (time: number) =>
  Effect.acquireRelease(
    Effect.sync(() => vi.setSystemTime(time)),
    () => Effect.sync(() => vi.useRealTimers()),
  );

const login = (expires: number): OAuthCredential => ({
  type: "oauth",
  access: "fake-access-token",
  refresh: "fake-refresh-token",
  expires,
});

const ask = (model: ModelRef) => ({ model, messages: [user("Hi.")] });

const providersOf = (listed: ReadonlyArray<{ readonly provider: string }>) => [
  ...new Set(listed.map(({ provider }) => provider)),
];

const sql = (file: string, ...statements: ReadonlyArray<string>) =>
  Effect.sync(() => {
    const db = new Database(file);
    for (const statement of statements) db.run(statement);
    db.close();
  });

const emptyLogin: OAuthCredential = { ...login(year2100), access: "" };

const seal =
  "UPDATE auth_credentials SET data = 'c2VhbGVkLWJ5LW9tcA==', salt = 'c2FsdC0wMTIz' WHERE credential_type = 'oauth'";
const disable =
  "UPDATE auth_credentials SET disabled_cause = 'oauth refresh failed: invalid_grant'";
const refuse = (providerKey: string) =>
  `INSERT INTO auth_credential_blocks (credential_id, provider_key, block_scope, blocked_until_ms, updated_at)
  SELECT id, '${providerKey}', 'oauth-org-policy', ${year2100}, 0 FROM auth_credentials WHERE credential_type = 'oauth'`;
const refuseByOrganization = refuse("anthropic:oauth");

const withEnv = (name: string, value: string) =>
  Effect.acquireRelease(
    Effect.sync(() => {
      const before = Bun.env[name];
      Bun.env[name] = value;
      return before;
    }),
    (before) =>
      Effect.sync(() => {
        if (before === undefined) delete Bun.env[name];
        else Bun.env[name] = before;
      }),
  );

// pi-ai renews logins with the global fetch, not with the one a call injects.
const recordedFetch = Effect.acquireRelease(
  Effect.sync(() => {
    const before = globalThis.fetch;
    const sent: Array<string> = [];
    globalThis.fetch = Object.assign(
      async (input: string | URL | Request) => {
        sent.push(input instanceof Request ? input.url : input.toString());
        return new Response("{}", { status: 400 });
      },
      { preconnect: before.preconnect },
    );
    return { before, sent };
  }),
  ({ before }) => Effect.sync(() => (globalThis.fetch = before)),
).pipe(Effect.map(({ sent }) => sent));

const filesOf = (file: string) =>
  Effect.promise(() =>
    Promise.all(
      [file, `${file}-wal`, `${file}-shm`].map(async (path) => {
        const { mtimeMs, ctimeMs } = await Bun.file(path).stat();
        return { path, mtimeMs, ctimeMs, bytes: await Bun.file(path).bytes() };
      }),
    ),
  );

interface Shape {
  readonly model: ModelRef;
  readonly stored: Parameters<typeof authFile>[1][string];
  readonly statement?: string;
  readonly ready: boolean;
}

const shapes: ReadonlyArray<readonly [string, Shape]> = [
  ["an API key", { model: opus, stored: copilotKey, ready: true }],
  ["a login", { model: opus, stored: login(year2100), ready: true }],
  ["a login that expires in 30 seconds", { model: opus, stored: login(now + 30_000), ready: true }],
  ["an expired login", { model: opus, stored: login(1), ready: false }],
  [
    "an expired login beside an API key",
    { model: fable, stored: [login(1), "stored-key-1"], ready: true },
  ],
  ["a sealed login", { model: opus, stored: login(year2100), statement: seal, ready: false }],
  [
    "a login omp disabled",
    { model: opus, stored: login(year2100), statement: disable, ready: false },
  ],
  [
    "a login its organization refuses",
    {
      model: fable,
      stored: login(year2100),
      statement: refuseByOrganization,
      ready: false,
    },
  ],
  [
    "a login its organization refuses beside an API key",
    {
      model: fable,
      stored: [login(year2100), "stored-key-1"],
      statement: refuseByOrganization,
      ready: true,
    },
  ],
  [
    "a login whose refusal names another provider",
    { model: fable, stored: login(year2100), statement: refuse("other:oauth"), ready: true },
  ],
  ["an empty API key", { model: fable, stored: "", ready: false }],
  ["an API key of only spaces", { model: fable, stored: " ", ready: false }],
  ["an API key of tabs and newlines", { model: fable, stored: "\t\n ", ready: false }],
  ["an API key with spaces around it", { model: fable, stored: " stored-key-1 ", ready: true }],
  ["an API key beside an empty one", { model: fable, stored: ["stored-key-1", ""], ready: true }],
  ["a login with an empty token", { model: fable, stored: emptyLogin, ready: false }],
  [
    "a login with a blank token",
    { model: fable, stored: { ...emptyLogin, access: " \t" }, ready: false },
  ],
  [
    "a login row that pi-ai reads as an API key of one space",
    {
      model: fable,
      stored: login(year2100),
      statement: `UPDATE auth_credentials SET data = '{"type":"api_key","key":" ","access":"access"}' WHERE credential_type = 'oauth'`,
      ready: false,
    },
  ],
  [
    "a login row with no access token at all",
    {
      model: fable,
      stored: login(year2100),
      statement: `UPDATE auth_credentials SET data = '{"refresh":"fake-refresh-token","expires":${year2100}}' WHERE credential_type = 'oauth'`,
      ready: false,
    },
  ],
  [
    "a login with an empty token beside an API key",
    { model: fable, stored: [emptyLogin, "stored-key-1"], ready: true },
  ],
  [
    "a login of a provider whose logins outlive their stored expiry",
    {
      model: { provider: "muse-code", model: "muse-spark-1.2" },
      stored: {
        ...login(1),
        access: JSON.stringify({ oauthAccessToken: "fake-access-token", apiKey: "stored-key-1" }),
      },
      ready: true,
    },
  ],
  [
    "an API key of a provider that shut down",
    {
      model: { provider: "yolo-auto", model: "yolo" },
      stored: "stored-key-1",
      ready: false,
    },
  ],
  ["no credential, while the environment holds a key", { model: fable, stored: [], ready: false }],
  [
    "an expired login, while the environment holds a key",
    { model: fable, stored: login(1), ready: false },
  ],
];

describe("a provider of pico/pi-providers", () => {
  it.effect.each(shapes)(
    "is listed as ready exactly when a reply sends it a request: %s",
    ([, shape]) =>
      Effect.gen(function* () {
        yield* at(now);
        yield* withEnv("ANTHROPIC_API_KEY", "env-key-0000");
        const { model: ref, stored, statement, ready } = shape;
        const fake = yield* fakeModel;
        fake.answer([status(400, {}, '{"error":{"message":"stop here"}}')]);
        const file = yield* authFile(yield* tempDir, { [ref.provider]: stored });
        if (statement !== undefined) yield* sql(file, statement);
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        const listed = yield* models.list({ ready: true });
        yield* models.reply(ask(ref));
        expect({ listed: providersOf(listed), asked: fake.seen.length > 0 }).toEqual({
          listed: ready ? [ref.provider] : [],
          asked: ready,
        });
      }).pipe(Effect.scoped),
  );

  const blank = [
    ["an empty API key", ""],
    ["an API key of one space", " "],
    ["a login with an empty token", emptyLogin],
  ] as const;
  it.effect.each(blank)("answers what to do, with no request and no ***, for %s", ([, stored]) =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      const file = yield* authFile(yield* tempDir, { anthropic: stored });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      expect(yield* models.reply(ask(fable))).toEqual({
        _tag: "Error",
        model: fable,
        error: {
          _tag: "Rejected",
          message: `found no credentials for anthropic in ${file}; log in to anthropic with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
        },
      });
      expect(fake.seen).toEqual([]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends the real key of a provider whose other key or login is blank", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const file = yield* authFile(yield* tempDir, { anthropic: [emptyLogin, "", "stored-key-1"] });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      yield* models.reply(ask(fable));
      expect(fake.seen.map(({ headers }) => headers.get("x-api-key"))).toEqual(["stored-key-1"]);
    }).pipe(Effect.scoped),
  );

  it.effect("stores no marker for an empty key at login, which ready would take for a key", () =>
    Effect.gen(function* () {
      const models = yield* startModels({ authFile: `${yield* tempDir}/agent.db` });
      const marked = (yield* models.providers).filter(({ provider }) => {
        const policy = authPolicyFor(provider)?.login;
        return policy?.kind === "api-key" && (policy.emptyFallback ?? "") !== "";
      });
      expect(marked).toEqual([]);
    }).pipe(Effect.scoped),
  );
});

describe("pico/models/list with ready", () => {
  it.effect(
    "answers the models list answers for the one provider with a login, and no other provider's",
    () =>
      Effect.gen(function* () {
        const file = yield* authFile(yield* tempDir, { "github-copilot": login(year2100) });
        const models = yield* startModels({ authFile: file });
        const all = yield* models.list({});
        const ready = yield* models.list({ ready: true });
        expect(ready).toStrictEqual(all.filter(({ provider }) => provider === "github-copilot"));
        expect(ready).toContainEqual(expect.objectContaining(opus));
        expect(providersOf(all).length).toBeGreaterThan(1);
      }).pipe(Effect.scoped),
  );

  const unusable = [
    [
      "is missing",
      (dir: string) => Effect.succeed(`${dir}/agent.db`),
      (file: string) =>
        `cannot read the credentials for github-copilot from ${file}: the file does not exist; log in to github-copilot with omp, or set pico/pi-providers/authFile, the path of a login file, in pico's settings`,
    ],
    [
      "is not SQLite",
      (dir: string) =>
        Effect.promise(async () => {
          await Bun.write(`${dir}/agent.db`, "not a database\n".repeat(300));
          return `${dir}/agent.db`;
        }),
      (file: string) =>
        `cannot read the credentials for github-copilot from ${file}: file is not a database`,
    ],
    [
      "holds only a sealed login",
      (dir: string) =>
        Effect.tap(authFile(dir, { "github-copilot": login(year2100) }), (file) => sql(file, seal)),
      (file: string) =>
        `the github-copilot login in ${file} is sealed with omp's key in the system keychain, which pico does not read; pico cannot use a sealed omp login until it has a login of its own`,
    ],
    [
      "holds only an expired login",
      (dir: string) => authFile(dir, { "github-copilot": login(1) }),
      (file: string) =>
        `the github-copilot login in ${file} has expired or was refused, and pico does not renew omp's logins; log in to github-copilot again with omp`,
    ],
  ] as const;
  it.effect.each(unusable)(
    "answers no model when agent.db %s, while list answers all and a reply still says what to do",
    ([, write, message]) =>
      Effect.gen(function* () {
        const fake = yield* fakeModel;
        const usable = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
        const all = yield* (yield* startModels({ authFile: usable })).list({});
        const file = yield* write(yield* tempDir);
        const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
        expect(yield* models.list({ ready: true })).toEqual([]);
        expect(yield* models.list({})).toStrictEqual(all);
        expect(yield* models.reply(ask(opus))).toEqual({
          _tag: "Error",
          model: opus,
          error: { _tag: "Rejected", message: message(file) },
        });
        expect(fake.seen).toEqual([]);
      }).pipe(Effect.scoped),
  );

  it.effect("follows a key omp adds and removes while pico runs", () =>
    Effect.gen(function* () {
      const file = yield* authFile(yield* tempDir, { "github-copilot": copilotKey });
      const models = yield* startModels({ authFile: file });
      const ready = Effect.map(models.list({ ready: true }), providersOf);
      const before = yield* ready;
      const omp = yield* Effect.acquireRelease(
        Effect.promise(() => AuthStorage.create(file, { copilotBillingProbe: false })),
        (omp) => Effect.sync(() => omp.close()),
      );
      yield* Effect.promise(() =>
        omp.credentials.set("openai", { type: "api_key", key: "sk-test-0123456789" }),
      );
      const added = yield* ready;
      yield* Effect.promise(() => omp.credentials.remove("openai"));
      expect([before, added, yield* ready]).toEqual([
        ["github-copilot"],
        ["github-copilot", "openai"],
        ["github-copilot"],
      ]);
    }).pipe(Effect.scoped),
  );

  it.effect("drops a provider once its login expires, though agent.db stays the same", () =>
    Effect.gen(function* () {
      yield* at(now);
      const file = yield* authFile(yield* tempDir, { "github-copilot": login(now + 600_000) });
      const models = yield* startModels({ authFile: file });
      const ready = Effect.map(models.list({ ready: true }), providersOf);
      const before = yield* ready;
      yield* at(now + 600_000);
      expect([before, yield* ready]).toEqual([["github-copilot"], []]);
    }).pipe(Effect.scoped),
  );

  it.effect("sends no request, and renews no expired login", () =>
    Effect.gen(function* () {
      yield* at(now);
      const sent = yield* recordedFetch;
      const file = yield* authFile(yield* tempDir, {
        anthropic: login(1),
        "github-copilot": login(1),
        "openai-codex": login(now + 30_000),
        openai: "sk-test-0123456789",
      });
      const models = yield* startModels({ authFile: file });
      for (const input of [{}, { ready: true }] as const) yield* models.list(input);
      expect(sent).toEqual([]);
      yield* models.reply(ask(gpt5));
      expect(sent).toHaveLength(1);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves agent.db, its WAL and its shared memory with the same bytes and times", () =>
    Effect.gen(function* () {
      const file = yield* authFile(yield* tempDir, {
        anthropic: login(1),
        "github-copilot": copilotKey,
      });
      yield* heldOpen(file);
      const before = yield* filesOf(file);
      const models = yield* startModels({ authFile: file });
      for (const input of [{}, { ready: true }] as const) yield* models.list(input);
      yield* models.check(opus);
      expect(yield* filesOf(file)).toEqual(before);
    }).pipe(Effect.scoped),
  );

  it.effect("leaves the turn of a provider's keys to its replies", () =>
    Effect.gen(function* () {
      const fake = yield* fakeModel;
      fake.answer([reply([{ type: "text", text: "Hello." }])]);
      const keys = ["stored-key-1", "stored-key-2", "stored-key-3"];
      const file = yield* authFile(yield* tempDir, { anthropic: keys });
      const models = yield* startModels({ authFile: file }, { fakeUrl: fake.url });
      for (let turn = 0; turn < 6; turn++) {
        yield* models.list({ ready: true });
        yield* models.reply(ask(fable));
      }
      expect(fake.seen.map(({ headers }) => headers.get("x-api-key"))).toEqual([...keys, ...keys]);
    }).pipe(Effect.scoped),
  );
});
