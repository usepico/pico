// Starts pico-runtime's daemon on a temporary home with a temporary HOME, then reaches pico/server
// the way any client does: the home's data dir, readEndpoint and connect, and nothing of the daemon.
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import * as Stream from "effect/Stream";
import * as Host from "@pico/host";
import { connect, readEndpoint } from "@pico/plugin-server/client";
import { endpointOf, spawned, tempDir } from "./runtime-process.ts";

const S1 = "01KDVDNA006WS0A7AS7VS1T4TR";
const I1 = "01KDVDNAZ9GMVY4WD7SY5WWXHK";
const model = { provider: "anthropic", model: "claude-fable-5" };

const main = Effect.gen(function* () {
  const root = yield* tempDir;
  const home = `${root}/home`;
  const shown = (text: string) => text.replaceAll(root, "<tmp>");
  yield* Console.log(`$ HOME=<tmp> bun packages/runtime/src/main.ts --home <tmp>/home daemon`);
  const daemon = yield* spawned({ args: ["--home", home, "daemon"], root });
  yield* daemon.ready;
  yield* Console.log(daemon.stdout().trimEnd());

  const dataDir = Host.dataDir(home, "@pico/plugin-server");
  yield* endpointOf(home);
  const endpoint = yield* readEndpoint(dataDir);
  yield* Console.log(`\n# client: readEndpoint(${shown(dataDir)}) → port ${endpoint.port}`);
  const client = yield* connect(endpoint);
  const tail = yield* client.subscribe("pico/transcript/tail", {});
  yield* Console.log("subscribe pico/transcript/tail → returned once Ready arrived");
  const created = yield* client.call("pico/loop/create", { id: S1, cwd: "/tmp/w", model });
  yield* Console.log(
    `call pico/loop/create ${Formatter.format({ id: S1, cwd: "/tmp/w", model })}\n  → ${Formatter.format(created)}`,
  );
  const sent = yield* client.call("pico/loop/send", { session: S1, id: I1, text: "hello" });
  yield* Console.log(
    `call pico/loop/send ${Formatter.format({ session: S1, id: I1, text: "hello" })}\n  → ${Formatter.format(sent)}`,
  );
  yield* Console.log("tail items until run-end:");
  yield* Stream.runForEachWhile(tail, (entry) =>
    Effect.as(
      Console.log(`  ${shown(Formatter.format(entry))}`),
      !(typeof entry === "object" && entry !== null && "kind" in entry && entry.kind === "run-end"),
    ),
  );

  yield* daemon.signal("SIGTERM");
  yield* Console.log(`\n$ kill -TERM <daemon>  → exit ${yield* daemon.exited}`);
  const after = yield* Effect.flip(Effect.flatMap(readEndpoint(dataDir), connect));
  yield* Console.log(`client: connect → ${after._tag}: ${shown(after.message)}`);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
