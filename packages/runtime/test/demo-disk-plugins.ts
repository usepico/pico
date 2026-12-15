// Builds pico-runtime into a temporary dir, installs the plugin fixtures into a temporary home with
// scripts/build-plugin.ts, and runs the binary on it: the report, calls through pico/server, then one
// home for each way a plugin on disk fails to load.
import * as Clock from "effect/Clock";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Stream from "effect/Stream";
import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { installed } from "./disk-plugins.ts";
import {
  clientOf,
  exists,
  fileText,
  finished,
  spawned,
  tempDir,
  writeFile,
} from "./runtime-process.ts";

const jsonText = (value: unknown) => `${JSON.stringify(value, null, 2)}\n`;

// A copy of a build whose package.json says another package or other versions, as a build by
// another kernel-api or effect would.
const copied = (from: string, to: string, edit: (text: string) => string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    yield* fs.makeDirectory(to, { recursive: true });
    yield* fs.copyFile(`${from}/index.js`, `${to}/index.js`);
    yield* fs.writeFileString(
      `${to}/package.json`,
      edit(yield* fs.readFileString(`${from}/package.json`)),
    );
  }).pipe(Effect.provide(BunFileSystem.layer));

const main = Effect.gen(function* () {
  const root = yield* tempDir;
  const shown = (text: string) => text.replaceAll(root, "<tmp>");
  const runtime = [`${root}/pico-runtime`];
  const build = yield* finished({
    runtime: [process.execPath, `${import.meta.dirname}/../../../scripts/build-runtime.ts`],
    args: ["--outfile", runtime[0] ?? ""],
    root,
  });
  yield* Console.log(`$ bun run build:runtime --outfile <tmp>/pico-runtime  → exit ${build.code}`);

  const daemonOn = (home: string) =>
    Effect.gen(function* () {
      yield* Console.log(`\n$ <tmp>/pico-runtime --home ${shown(home)} daemon`);
      const start = yield* Clock.currentTimeMillis;
      const daemon = yield* spawned({ runtime, args: ["--home", home, "daemon"], root });
      yield* daemon.ready;
      yield* Console.log(shown(daemon.stdout().trimEnd()));
      return { daemon, after: (yield* Clock.currentTimeMillis) - start };
    });

  const home = `${root}/home`;
  const versions = yield* installed(root, home, {
    "@acme/plugin-todo": "plugin-todo",
    "@acme/plugin-audit": "plugin-audit",
    "@acme/plugin-boom": "plugin-boom",
    "@acme/plugin-not-plugin": "plugin-not-plugin",
    "@acme/plugin-impostor": "plugin-impostor",
    "@pico/plugin-loop": "plugin-todo",
  });
  const boom = `${home}/plugins/@acme/plugin-boom/${versions["@acme/plugin-boom"]}`;
  yield* copied(boom, `${home}/plugins/@acme/plugin-next-api/v1`, (text) =>
    text.replace("plugin-boom", "plugin-next-api").replace('"0.1.0"', '"1.0.0"'),
  );
  yield* copied(boom, `${home}/plugins/@acme/plugin-next-effect/v1`, (text) =>
    text.replace("plugin-boom", "plugin-next-effect").replace('"4.2.0"', '"5.0.0"'),
  );
  yield* copied(boom, `${home}/plugins/@acme/plugin-renamed/v1`, (text) => text);
  const all = {
    ...versions,
    "@acme/plugin-next-api": "v1",
    "@acme/plugin-next-effect": "v1",
    "@acme/plugin-renamed": "v1",
    "@acme/plugin-missing": "0123456789ab",
  };
  yield* writeFile(`${home}/state/plugins.json`, jsonText(all));
  yield* writeFile(`${home}/user/pico.toml`, '[plugins."@acme/plugin-todo"]\nlimit = "3"\n');
  const todo = `plugins/@acme/plugin-todo/${versions["@acme/plugin-todo"]}`;
  for (const file of ["state/plugins.json", "user/pico.toml", `${todo}/package.json`])
    yield* Console.log(`# <tmp>/home/${file}\n${(yield* fileText(`${home}/${file}`)).trimEnd()}`);
  const { daemon } = yield* daemonOn(home);

  const client = yield* clientOf(home);
  const call = (action: string, input: Record<string, unknown>) =>
    Effect.gen(function* () {
      const outcome = yield* client.call(action, input as never);
      yield* Console.log(
        `call ${action} ${Formatter.format(input)}\n  → ${Formatter.format(outcome)}`,
      );
    });
  yield* Console.log(
    "\n# client: connects through <tmp>/home/data/@pico/plugin-server/server.json",
  );
  yield* call("acme/todo/add", { title: "x" });
  yield* call("acme/audit/log", {});
  yield* call("acme/todo/list", {});
  const counted = yield* client.subscribe("acme/todo/count", { n: "3" });
  yield* Console.log(
    `subscribe acme/todo/count { n: "3" }\n  → ${Formatter.format(yield* Stream.runCollect(counted))}`,
  );
  yield* call("acme/audit/session", { id: "01KDVDNA006WS0A7AS7VS1T4TR", cwd: "/tmp/w" });
  yield* daemon.signal("SIGTERM");
  yield* Console.log(`$ kill -TERM <daemon>  → exit ${yield* daemon.exited}`);

  const second = `${root}/home2`;
  const others = yield* installed(root, second, {
    "@acme/plugin-todo": "plugin-todo",
    "@acme/plugin-audit": "plugin-audit",
    "@acme/plugin-hang": "plugin-hang",
    "@acme/plugin-hang-too": "plugin-hang-too",
  });
  const hung = yield* daemonOn(second);
  yield* Console.log(`# ready ${(hung.after / 1000).toFixed(1)} s after the start`);
  yield* hung.daemon.signal("SIGTERM");
  yield* hung.daemon.exited;

  const marker = `${second}/plugins/@acme/plugin-todo/${others["@acme/plugin-todo"]}/imported`;
  for (const table of ['limit = "x"', "enabled = false"]) {
    yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.remove(marker, { force: true })).pipe(
      Effect.provide(BunFileSystem.layer),
    );
    yield* writeFile(
      `${second}/state/plugins.json`,
      jsonText({
        "@acme/plugin-todo": others["@acme/plugin-todo"],
        "@acme/plugin-audit": others["@acme/plugin-audit"],
      }),
    );
    yield* writeFile(`${second}/user/pico.toml`, `[plugins."@acme/plugin-todo"]\n${table}\n`);
    yield* Console.log(`\n# <tmp>/home2/user/pico.toml: [plugins."@acme/plugin-todo"] ${table}`);
    const run = yield* daemonOn(second);
    yield* Console.log(`# todo's import marker exists: ${yield* exists(marker)}`);
    yield* run.daemon.signal("SIGTERM");
    yield* run.daemon.exited;
  }

  const broken = `${root}/broken`;
  yield* writeFile(`${broken}/state/plugins.json`, '{"@acme/plugin-todo": ');
  const refused = yield* finished({ runtime, args: ["--home", broken, "daemon"], root });
  yield* Console.log(
    `\n$ <tmp>/pico-runtime --home <tmp>/broken daemon   # state/plugins.json holds {"@acme/plugin-todo": \n${shown(refused.stderr).trimEnd()}\nexit ${refused.code}`,
  );
}).pipe(Effect.scoped);

await Effect.runPromise(main);
