// Builds pico-runtime into a temporary dir and runs the binary with a temporary HOME: version, the usage
// errors with their exit codes, then the daemon on a temporary home that holds this checkout's plugins,
// which a client reaches the way any client does: the home's data dir, readEndpoint and connect, and
// nothing of the daemon.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Host from "@pico/host";
import { connect, readEndpoint } from "@pico/plugin-server/client";
import { endpointOf, finished, spawned, tempDir } from "./runtime-process.ts";

const main = Effect.gen(function* () {
  const root = yield* tempDir;
  const home = `${root}/home`;
  const shown = (text: string) => text.replaceAll(root, "<tmp>");
  const binary = `${root}/pico-runtime`;
  const runtime = [binary];
  const command = (args: ReadonlyArray<string>) =>
    shown(["$ HOME=<tmp>", binary, ...args.map((arg) => (arg === "" ? '""' : arg))].join(" "));

  yield* Console.log(`$ bun run build:runtime --outfile ${shown(binary)}`);
  const build = yield* finished({
    runtime: [process.execPath, `${import.meta.dirname}/../../../scripts/build-runtime.ts`],
    args: ["--outfile", binary],
    root,
  });
  yield* Console.log(`exit ${build.code}`);

  for (const args of [
    ["--home", home, "version"],
    ["daemon"],
    ["--home", home, "bogus"],
    ["--home", home, "daemon", "--nope"],
    ["daemon", "--help", "--nope"],
    ["--home", ""],
    ["--home", home],
  ]) {
    const run = yield* finished({ runtime, args, root });
    const output = [
      run.stdout.includes("USAGE") ? "stdout: <the help>" : `stdout: ${run.stdout.trimEnd()}`,
      ...(run.stderr === "" ? [] : [`stderr: ${shown(run.stderr).trim().replaceAll("\n", " / ")}`]),
    ];
    yield* Console.log(`\n${command(args)}\n${output.join("\n")}\nexit ${run.code}`);
  }

  yield* Console.log(`\n$ bun scripts/install-plugins.ts --home ${shown(home)}`);
  const plugins = yield* finished({
    runtime: [process.execPath, `${import.meta.dirname}/../../../scripts/install-plugins.ts`],
    args: ["--home", home],
    root,
  });
  yield* Console.log(`${shown(plugins.stdout).trimEnd()}\nexit ${plugins.code}`);

  yield* Console.log(`\n${command(["--home", home, "daemon"])}`);
  const daemon = yield* spawned({ runtime, args: ["--home", home, "daemon"], root });
  yield* daemon.ready;
  yield* Console.log(daemon.stdout().trimEnd());

  const dataDir = Host.dataDir(home, "@pico/plugin-server");
  yield* endpointOf(home);
  const endpoint = yield* readEndpoint(dataDir);
  yield* Console.log(`\n# client: readEndpoint(${shown(dataDir)}) → port ${endpoint.port}`);
  const client = yield* connect(endpoint);
  const listed = yield* client.call("pico/transcript/list", {});
  yield* Console.log(`call pico/transcript/list {}\n  → ${Formatter.format(listed)}`);

  yield* daemon.signal("SIGTERM");
  yield* Console.log(`\n$ kill -TERM <daemon>  → exit ${yield* daemon.exited}`);
  const after = yield* Effect.flip(Effect.flatMap(readEndpoint(dataDir), connect));
  yield* Console.log(`client: connect → ${after._tag}: ${shown(after.message)}`);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
