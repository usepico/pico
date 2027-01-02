// Runs pico the way a user's home does: a release of this checkout written once per test file by
// scripts/release.ts, its daemon in a process of its own on a home with fixtures as the user's plugins, and
// Anthropic replaced by a local fake that answers each user message with "Reply to: <message>".
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Exit from "effect/Exit";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import * as Scope from "effect/Scope";
import * as Semaphore from "effect/Semaphore";
import { tempDir } from "@usepico/kernel/testing";
import { seedSettings } from "@usepico/settings/testing";
import {
  authFile,
  called,
  fakeAnthropic,
  overloaded,
  type Reply,
  said,
  serve,
} from "@usepico/pi-providers/testing";
import { connectWith } from "@usepico/server/protocol";
import { EndpointJson, readFile, writeFile } from "@usepico/ui-page/testing";
import { exists } from "./daemon.ts";
import { ownedBy } from "./owner.ts";
import { finished, transport } from "./plugins.ts";

const fixtures = `${import.meta.dirname}/../../test/fixtures`;

const desktop = "plugins/ui/desktop";

const releaseOf = Effect.gen(function* () {
  const release = `${yield* tempDir}/release`;
  yield* finished("scripts/release.ts", "--out", release);
  return release;
});

// Runs the page in `file` of the release's window, in place of the app's own.
const pageIn = (release: string, file: string, text: string) =>
  Effect.gen(function* () {
    yield* writeFile(`${release}/${desktop}/src/${file}`, text);
    const shell = `${release}/${desktop}/src/shell.ts`;
    const source = yield* readFile(shell);
    yield* writeFile(shell, source.replace("/page/page.ts`", `/${file}\``));
  });

const testPage = (name: string) => readFile(`${import.meta.dirname}/../${name}`);

// A release of this checkout, whose window starts as it does for a user: its first open starts a new chat.
// layer and hooked give the window the start it had before presets, one blank Space, by a handler of
// pico/ui/first-open that names no preset, so the tests that need an empty first Panel get one.
export class FirstParty extends Context.Service<FirstParty, string>()("test/FirstParty") {
  static readonly firstOpen = Layer.effect(FirstParty, releaseOf);

  static readonly layer = Layer.effect(
    FirstParty,
    Effect.gen(function* () {
      const release = yield* releaseOf;
      yield* pageIn(release, "blank.ts", yield* testPage("test/blank-page.ts"));
      return release;
    }),
  );

  // Ones whose window runs on a device that cannot store copies.
  static readonly brokenCopies = Layer.effect(
    FirstParty,
    Effect.gen(function* () {
      const release = yield* releaseOf;
      yield* pageIn(release, "broken-copies.ts", yield* testPage("test/broken-copies-page.ts"));
      return release;
    }),
  );

  // Ones whose window runs test/layout-page.ts.
  static readonly firstOpenHooked = Layer.effect(
    FirstParty,
    Effect.gen(function* () {
      const release = yield* releaseOf;
      yield* pageIn(release, "hooked.ts", yield* testPage("test/layout-page.ts"));
      return release;
    }),
  );

  static readonly hooked = Layer.effect(
    FirstParty,
    Effect.gen(function* () {
      const release = yield* releaseOf;
      const page = (yield* testPage("test/layout-page.ts")).replace(
        "const blankFirstOpen = false;",
        "const blankFirstOpen = true;",
      );
      yield* pageIn(release, "hooked.ts", page);
      return release;
    }),
  );
}

// A layer for the file whose service answers one value with `home`, made by the first test that asks and kept until
// the file's layer closes. A test whose start was interrupted leaves nothing behind, so the next test makes it
// again. Tests that need the same kind of home each ask the service, as in
// `class Harbor extends Context.Service<Harbor, Shared<Home>>()("Harbor") { static layer = sharedHome(Harbor, make) }`.
export interface Shared<A> {
  readonly home: Effect.Effect<A>;
}

export const sharedHome = <I, A, R>(
  key: Context.Key<I, Shared<A>>,
  make: Effect.Effect<A, never, R | Scope.Scope>,
) =>
  Layer.effect(
    key,
    Effect.gen(function* () {
      const file = yield* Scope.Scope;
      const context = yield* Effect.context<R>();
      const lock = yield* Semaphore.make(1);
      let made: { readonly value: A } | undefined;
      const home = Effect.gen(function* () {
        if (made !== undefined) return made.value;
        const scope = yield* Scope.fork(file);
        const value = yield* make.pipe(
          Scope.provide(scope),
          Effect.provideContext(context),
          Effect.onError(() => Scope.close(scope, Exit.void)),
        );
        made = { value };
        return value;
      });
      return { home: lock.withPermit(home) };
    }),
  );

const textOf = (body: unknown): string => {
  const { messages } = Schema.decodeUnknownSync(
    Schema.Struct({
      messages: Schema.Array(Schema.Struct({ role: Schema.String, content: Schema.Unknown })),
    }),
  )(body);
  const content = messages.at(-1)?.content;
  if (typeof content === "string") return content;
  return Schema.decodeUnknownSync(
    Schema.Array(Schema.Struct({ text: Schema.optional(Schema.String) })),
  )(content)
    .map(({ text }) => text ?? "")
    .join("");
};

export const replyTo = (text: string) => `Reply to: ${text}`;

export const toolDone = "The command ran.";

const sayPrefix = "say: ";

// The message the fake answers with text, word for word.
export const saying = (text: string) => `${sayPrefix}${text}`;

const failPrefix = "fail: ";

// The message the fake answers with an overloaded error, so that the run ends Failed.
export const failing = (text: string) => `${failPrefix}${text}`;

const holdPrefix = "hold: ";

// The message the fake never answers, so that the run stays open.
export const holding = (text: string) => `${holdPrefix}${text}`;

const gatePrefix = "gate: ";

const opened = new Set<string>();
const waiting = new Map<string, Array<() => void>>();

// The message the fake answers with replyTo(message) only once releaseGate names it, so that the run stays
// open for as long as the test needs and then ends by itself.
export const gating = (text: string) => `${gatePrefix}${text}`;

// Lets the fake answer the gated message, also one that has not arrived yet.
export const releaseGate = (text: string) => {
  opened.add(text);
  for (const resolve of waiting.get(text) ?? []) resolve();
  waiting.delete(text);
};

const gated =
  (fake: ReturnType<typeof fakeAnthropic>) =>
  async (given: string | URL | Request, init?: RequestInit): Promise<Response> => {
    const input = given instanceof Request ? given : new Request(given.toString(), init);
    const body: unknown = await input
      .clone()
      .arrayBuffer()
      .then((raw) => {
        const bytes =
          input.headers.get("content-encoding") === "gzip"
            ? Bun.gunzipSync(new Uint8Array(raw))
            : new Uint8Array(raw);
        return JSON.parse(new TextDecoder().decode(bytes));
      });
    const text = textOf(body);
    if (text.startsWith(gatePrefix) && !opened.has(text))
      await new Promise<void>((resolve) => {
        waiting.set(text, [...(waiting.get(text) ?? []), resolve]);
        input.signal.addEventListener("abort", () => resolve());
      });
    return fake.fetch(input);
  };

const usagePrefix = "usage: ";

// The message the fake answers with usage as the provider reports it, in tokens, and then "ok".
export const filling = (usage: {
  readonly input: number;
  readonly cacheRead?: number;
  readonly cacheWrite?: number;
}) => `${usagePrefix}${JSON.stringify(usage)}`;

const usageOf = (body: unknown) => {
  const text = textOf(body);
  if (!text.startsWith(usagePrefix)) return undefined;
  const { input, cacheRead = 0, cacheWrite = 0 } = JSON.parse(text.slice(usagePrefix.length));
  return { input, cacheRead, cacheWrite, output: 900 };
};

const readPrefix = "read: ";

const askPrefix = "ask: ";

const editPrefix = "edit: ";

// The message the fake answers by calling the edit tool with the patch that follows.
export const editing = (patch: string) => `${editPrefix}${patch}`;

// The message the fake answers by calling the ask tool with the JSON that follows.
export const asking = (questions: ReadonlyArray<Schema.Json>) =>
  `${askPrefix}${JSON.stringify({ questions })}`;

// The message the fake answers by reading the file with read.
export const reading = (path: string) => `${readPrefix}${path}`;

// Answers "tool: <command>" by thinking and then running the command with bash, "read: <path>" by
// reading the file, "ask: <json>" by calling the ask tool, and the result of either with toolDone; "say: <text>" with the text; any other
// message with replyTo.
const scripted = (body: unknown, at: number): Reply => {
  const text = textOf(body).replace(/^\[from pico\/sessions\]\n/u, "");
  if (text.startsWith("tool: "))
    return [
      { type: "thinking", text: "I will run it.", signature: "sig" },
      called(`toolu_${at + 1}`, "bash", { command: text.slice("tool: ".length) }),
    ];
  if (text.startsWith(readPrefix))
    return [called(`toolu_${at + 1}`, "read", { path: text.slice(readPrefix.length) })];
  if (text.startsWith(editPrefix))
    return [called(`toolu_${at + 1}`, "edit", { input: text.slice(editPrefix.length) })];
  if (text.startsWith(askPrefix))
    return [called(`toolu_${at + 1}`, "ask", JSON.parse(text.slice(askPrefix.length)))];
  if (text.startsWith(failPrefix)) return overloaded;
  // fakeAnthropic leaves a request without a reply open until it is aborted.
  if (text.startsWith(holdPrefix)) return undefined as never;
  if (text.startsWith(sayPrefix)) return [said(text.slice(sayPrefix.length))];
  if (text.startsWith(usagePrefix)) return [said("ok")];
  return [said(text === "" ? toolDone : replyTo(text))];
};

// Turns palette-ui off, so that Mod+T and the + of a Panel show the window's dropdown, which is what a test of
// the dropdown needs.
export const paletteOff = '[plugins."@usepico/palette-ui"]\nenabled = false\n';

// A list of first-party plugins by the name of their folder in plugins/, such as "conversation-ui".
export type PluginList = ReadonlyArray<string>;

const listFile = (home: string) => `${home}/test-plugin-list.json`;

const Manifest = Schema.fromJsonString(Schema.Struct({ name: Schema.String }));

const ListJson = Schema.fromJsonString(Schema.Array(Schema.String));

// The package name of each first-party plugin of the release: the folders of plugins/ that hold a package.json.
const firstPartyOf = (release: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const names = new Map<string, string>();
    for (const folder of yield* fs.readDirectory(`${release}/plugins`)) {
      const manifest = `${release}/plugins/${folder}/package.json`;
      if (!(yield* fs.exists(manifest))) continue;
      const { name } = yield* Schema.decodeEffect(Manifest)(yield* fs.readFileString(manifest));
      names.set(folder, name);
    }
    return names;
  });

// The pico.toml that turns off every first-party plugin that the list leaves out, and the packages it keeps on.
const onlyListed = (release: string, list: PluginList) =>
  Effect.gen(function* () {
    const all = yield* firstPartyOf(release);
    const unknown = list.filter((folder) => !all.has(folder));
    if (unknown.length > 0)
      return yield* Effect.die(
        `not first-party plugins: ${unknown.join(", ")}; the release has ${[...all.keys()].join(", ")}`,
      );
    const kept = list.map((folder) => all.get(folder) ?? folder);
    return {
      kept,
      toml: [...all.values()]
        .map((name) => `[plugins."${name}"]\nenabled = ${kept.includes(name)}\n`)
        .join("\n"),
    };
  });

// A home of the release, whose pico/pi-providers calls the fake through the login file saved for it, with
// extraToml as pico.toml and each fixture that extraToml names in user/plugins/. requests holds what
// the fake was asked, and titleRequests the requests for a session's title.
// `only` starts these first-party plugins and turns every other one off, also one added to the repo later.
// startDaemon then fails unless each listed plugin reports on.
export const picoHomeWith = (extraToml = "", only?: PluginList) =>
  Effect.gen(function* () {
    const release = yield* FirstParty;
    const dir = yield* tempDir;
    const home = `${dir}/home`;
    const fake = fakeAnthropic(scripted, { usage: usageOf });
    const base = yield* serve({ ...fake, fetch: gated(fake) });
    const auth = yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789");
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(`${home}/user/plugins`, { recursive: true });
    for (const folder of yield* fs.readDirectory(fixtures)) {
      if (!extraToml.includes(`"@acme/${folder}"`)) continue;
      for (const each of ["package.json", "src"])
        yield* fs.copy(`${fixtures}/${folder}/${each}`, `${home}/user/plugins/${folder}/${each}`);
    }
    if (only === undefined) yield* writeFile(`${home}/user/pico.toml`, extraToml);
    else {
      const { kept, toml } = yield* onlyListed(release, only);
      yield* writeFile(`${home}/user/pico.toml`, `${extraToml}\n${toml}`);
      yield* writeFile(listFile(home), yield* Schema.encodeEffect(ListJson)(kept));
    }
    yield* seedSettings(`${home}/data/@usepico/settings`, { "pico/pi-providers/authFile": auth });
    return {
      dir,
      home,
      release,
      env: { ANTHROPIC_BASE_URL: base, HOME: dir },
      requests: fake.requests,
      titleRequests: fake.titleRequests,
    };
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

// Changes the source of the user's plugin in user/plugins/<folder>/src/ui.ts for the next daemon.
export const changeUi = (home: string, folder: string, change: (source: string) => string) => {
  const file = `${home}/user/plugins/${folder}/src/ui.ts`;
  return Effect.flatMap(readFile(file), (source) => writeFile(file, change(source)));
};

// The home with a release of its own for the next daemon, of another version, where the front end of the
// plugin in plugins/<name> sets updated on the page it runs in.
export const updateUi = <A extends { readonly dir: string; readonly release: string }>(
  home: A,
  name: string,
) =>
  Effect.gen(function* () {
    const release = `${home.dir}/release`;
    const copy = Bun.spawnSync(["cp", "-R", home.release, release]);
    if (copy.exitCode !== 0) return yield* Effect.die(`cp -R: ${copy.stderr.toString()}`);
    const ui = `${release}/plugins/${name}/src/ui.ts`;
    yield* writeFile(ui, `${yield* readFile(ui)}\nReflect.set(globalThis, "updated", true);\n`);
    yield* writeFile(`${release}/release.json`, '{"version":"next"}\n');
    return { ...home, release };
  });

const readyLine = /^pico-daemon ready$/mu;

// The packages a home was made to keep on by picoHomeWith's list, none for a home without one. The list
// lives in the home so that every start of it is checked, however the caller got the home.
const listedIn = (home: string) =>
  Effect.gen(function* () {
    const file = Bun.file(listFile(home));
    if (!(yield* Effect.promise(() => file.exists()))) return [];
    return yield* Schema.decodeEffect(ListJson)(yield* Effect.promise(() => file.text()));
  }).pipe(Effect.orDie);

const offListed = (report: string, listed: ReadonlyArray<string>) =>
  listed.flatMap((name) => {
    const row = report
      .split("\n")
      .find((line) => line.startsWith(`${name} `) || line.startsWith(`${name}\t`));
    if (row === undefined) return [`${name} is not in the report`];
    return /^\S+ +\S+ +on$/u.test(row) ? [] : [row];
  });

// The daemon on the home until stop or the end of the scope, with its report of each plugin.
export const startDaemon = (home: {
  readonly home: string;
  readonly release: string;
  readonly env: Record<string, string>;
}) =>
  Effect.gen(function* () {
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn(
          [
            `${home.release}/pico-runtime`,
            "--no-env-file",
            `--config=${home.release}/bunfig.toml`,
            `--tsconfig-override=${home.release}/tsconfig.json`,
            `--preload=${import.meta.dirname}/daemon-owner.ts`,
            `${home.release}/packages/runtime/src/main.ts`,
            "--home",
            home.home,
            "daemon",
          ],
          {
            cwd: home.home,
            env: { ...process.env, ...home.env, ...ownedBy(process.pid) },
            stdout: "pipe",
            stderr: "pipe",
          },
        ),
      ),
      (child) => Effect.promise(() => (child.kill("SIGTERM"), child.exited)),
    );
    const out = { stdout: "", stderr: "" };
    for (const name of ["stdout", "stderr"] as const)
      void (async () => {
        for await (const chunk of child[name]) out[name] += new TextDecoder().decode(chunk);
      })();
    while (!readyLine.test(out.stdout) && child.exitCode === null) yield* Effect.sleep("20 millis");
    if (!readyLine.test(out.stdout))
      return yield* Effect.die(
        `the daemon exited ${child.exitCode} before it was ready: ${out.stderr}`,
      );
    const stdout = out.stdout;
    const off = offListed(stdout, yield* listedIn(home.home));
    if (off.length > 0)
      return yield* Effect.die(`a plugin of the test's list is not on:\n${off.join("\n")}`);
    return {
      report: stdout,
      pid: child.pid,
      stop: Effect.promise(async () => {
        child.kill("SIGTERM");
        await child.exited;
      }),
    };
  });

// A client of the home's pico/server that answers each call's outcome, failed or not.
export const clientOn = (home: string) =>
  Effect.gen(function* () {
    const serverDir = `${home}/data/@usepico/server`;
    while (!(yield* exists(`${serverDir}/server.json`))) yield* Effect.sleep("20 millis");
    const endpoint = yield* Effect.flatMap(
      readFile(`${serverDir}/server.json`),
      Schema.decodeUnknownEffect(EndpointJson),
    ).pipe(Effect.orDie);
    const client = yield* Effect.orDie(connectWith(transport, endpoint));
    return (action: string, input: Schema.Json) => Effect.orDie(client.call(action, input));
  });

// A client of the home's pico/server, as a script outside the window would use; each call fails the
// test unless the action succeeds.
export const scriptOn = (home: string) =>
  Effect.gen(function* () {
    const serverDir = `${home}/data/@usepico/server`;
    while (!(yield* exists(`${serverDir}/server.json`))) yield* Effect.sleep("20 millis");
    const endpoint = yield* Effect.flatMap(
      readFile(`${serverDir}/server.json`),
      Schema.decodeUnknownEffect(EndpointJson),
    ).pipe(Effect.orDie);
    const client = yield* Effect.orDie(connectWith(transport, endpoint));
    return (action: string, input: Schema.Json) =>
      client.call(action, input).pipe(
        Effect.orDie,
        Effect.flatMap((outcome) =>
          outcome._tag === "Success"
            ? Effect.succeed(outcome.output)
            : Effect.die(`${action} failed: ${outcome.message}`),
        ),
      );
  });
