// Runs pico the way a user's home does: this checkout's plugins built once per test file by
// scripts/install-plugins.ts, the daemon from packages/runtime's main in a bun process of its own on
// a home linked to them, and Anthropic replaced by a local fake that answers each user message with
// "Reply to: <message>".
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Layer from "effect/Layer";
import * as Schema from "effect/Schema";
import { tempDir } from "@usepico/kernel/testing";
import { authFile, called, fakeAnthropic, type Reply, said, serve } from "@usepico/pi/testing";
import { connectWith } from "@usepico/server/protocol";
import { EndpointJson, readFile, writeFile } from "@usepico/ui-page/testing";
import { exists } from "./daemon.ts";
import { transport } from "./plugins.ts";

const root = `${import.meta.dirname}/../../../..`;

const finished = (command: ReadonlyArray<string>) =>
  Effect.promise(async () => {
    const child = Bun.spawn([...command], {
      cwd: root,
      stdout: "pipe",
      stderr: "pipe",
    });
    const [code, stdout, stderr] = await Promise.all([
      child.exited,
      new Response(child.stdout).text(),
      new Response(child.stderr).text(),
    ]);
    if (code !== 0) throw new Error(`${command.join(" ")} exited ${code}: ${stderr}`);
    return stdout;
  });

// The fixtures of plugins/ui/test/fixtures that a home holds beside this checkout's plugins, each
// off until its home's pico.toml turns it on.
const fixtures = [
  "bad-ui",
  "bare-ui",
  "broken-md-ui",
  "broken-ui",
  "bubbles-ui",
  "crashing-md-ui",
  "crashing-row-ui",
  "drafts-ui",
  "fancy-chat-ui",
  "liar-ui",
  "model-ui",
  "notes-ui",
  "read-only-ui",
  "rival-chat-ui",
  "solarized-ui",
  "squatter-md-ui",
  "squatter-ui",
  "swatch-a-ui",
  "swatch-b-ui",
  "thief-ui",
  "token-thief-ui",
];

const Versions = Schema.fromJsonString(Schema.Record(Schema.String, Schema.String));

// The directory install-plugins installed every plugin of this checkout into, as plugins/ and
// state/plugins.json, with the fixtures built by scripts/build-plugin.ts beside them.
export class FirstParty extends Context.Service<FirstParty, string>()("test/FirstParty") {
  static readonly layer = Layer.effect(
    FirstParty,
    Effect.gen(function* () {
      const dir = yield* tempDir;
      yield* finished([process.execPath, `${root}/scripts/install-plugins.ts`, "--home", dir]);
      const built = yield* Effect.forEach(
        fixtures,
        (fixture) =>
          Effect.map(
            finished([
              process.execPath,
              `${root}/scripts/build-plugin.ts`,
              `${root}/plugins/ui/test/fixtures/${fixture}`,
              "--out",
              `${dir}/plugins/@acme/${fixture}`,
            ]),
            (version) => [`@acme/${fixture}`, version.trim()] as const,
          ),
        { concurrency: "unbounded" },
      );
      const json = `${dir}/state/plugins.json`;
      const installed = yield* Effect.orDie(Schema.decodeEffect(Versions)(yield* readFile(json)));
      yield* writeFile(
        json,
        yield* Effect.orDie(
          Schema.encodeEffect(Versions)({ ...installed, ...Object.fromEntries(built) }),
        ),
      );
      return dir;
    }),
  );
}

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

const readPrefix = "read: ";

// The message the fake answers by reading the file with read.
export const reading = (path: string) => `${readPrefix}${path}`;

// Answers "tool: <command>" by thinking and then running the command with bash, "read: <path>" by
// reading the file, and the result of either with toolDone; "say: <text>" with the text; any other
// message with replyTo.
const scripted = (body: unknown, at: number): Reply => {
  const text = textOf(body);
  if (text.startsWith("tool: "))
    return [
      { type: "thinking", text: "I will run it.", signature: "sig" },
      called(`toolu_${at + 1}`, "bash", { command: text.slice("tool: ".length) }),
    ];
  if (text.startsWith(readPrefix))
    return [called(`toolu_${at + 1}`, "read", { path: text.slice(readPrefix.length) })];
  if (text.startsWith(sayPrefix)) return [said(text.slice(sayPrefix.length))];
  return [said(text === "" ? toolDone : replyTo(text))];
};

// A home with this checkout's plugins, whose pico/pi calls the fake, and pico.toml's extra
// tables after its own. requests holds what the fake was asked.
export const picoHomeWith = (extraToml = "") =>
  Effect.gen(function* () {
    const plugins = yield* FirstParty;
    const dir = yield* tempDir;
    const home = `${dir}/home`;
    const fake = fakeAnthropic(scripted);
    const base = yield* serve(fake);
    const auth = yield* authFile(`${dir}/agent.db`, "sk-ant-test-0123456789");
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) =>
      Effect.andThen(
        fs.makeDirectory(`${home}/user`, { recursive: true }),
        fs.makeDirectory(`${home}/state`, { recursive: true }),
      ).pipe(Effect.andThen(fs.symlink(`${plugins}/plugins`, `${home}/plugins`))),
    ).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);
    yield* writeFile(
      `${home}/user/pico.toml`,
      `[plugins."@usepico/pi"]\nauthFile = "${auth}"\n${extraToml}`,
    );
    yield* writeFile(
      `${home}/state/plugins.json`,
      yield* readFile(`${plugins}/state/plugins.json`),
    );
    return { dir, home, env: { ANTHROPIC_BASE_URL: base, HOME: dir }, requests: fake.requests };
  });

// Installs another build of the plugin in the home for the next daemon, whose ui module has another
// sha256 and sets updated on the page it runs in.
export const updateUi = (home: string, plugin: string) =>
  Effect.gen(function* () {
    const json = `${home}/state/plugins.json`;
    const versions = yield* Schema.decodeEffect(Versions)(yield* readFile(json));
    const next = "0123456789ab";
    const dir = `${home}/plugins/${plugin}`;
    const fs = yield* FileSystem.FileSystem;
    yield* fs.copy(`${dir}/${versions[plugin]}`, `${dir}/${next}`);
    const ui = `${dir}/${next}/dist/ui.js`;
    yield* fs.writeFileString(ui, `${yield* fs.readFileString(ui)}\nglobalThis.updated = true;\n`);
    yield* writeFile(json, yield* Schema.encodeEffect(Versions)({ ...versions, [plugin]: next }));
  }).pipe(Effect.provide(BunFileSystem.layer), Effect.orDie);

const readyLine = /^pico-daemon ready$/mu;

// The daemon on the home until stop or the end of the scope, with its report of each plugin.
export const startDaemon = (home: {
  readonly home: string;
  readonly env: Record<string, string>;
}) =>
  Effect.gen(function* () {
    const child = yield* Effect.acquireRelease(
      Effect.sync(() =>
        Bun.spawn(
          [process.execPath, `${root}/packages/runtime/src/main.ts`, "--home", home.home, "daemon"],
          {
            cwd: root,
            env: { ...process.env, ...home.env },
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
    return {
      report: stdout,
      stop: Effect.promise(async () => {
        child.kill("SIGTERM");
        await child.exited;
      }),
    };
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
