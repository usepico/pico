import * as Console from "effect/Console";
import * as Context from "effect/Context";
import * as Effect from "effect/Effect";
import * as Layer from "effect/Layer";
import * as Stdio from "effect/Stdio";
import * as Host from "@pico/host";
import { builtins } from "./builtins.ts";
import { removeDaemonFile, writeDaemonFile } from "./daemon-file.ts";
import { homeOf } from "./home.ts";
import { holdHomeLock } from "./home-lock.ts";
import { listen } from "./listener.ts";
import { makeToken } from "./token.ts";

export const daemon = Effect.gen(function* () {
  const home = yield* homeOf(yield* (yield* Stdio.Stdio).args);
  yield* holdHomeLock(home);
  const host = yield* Layer.build(Host.layer({ home, plugins: builtins }));
  yield* Console.log(Host.reportText(Context.get(host, Host.Report)));
  const token = yield* makeToken;
  const port = yield* listen(token);
  yield* Effect.addFinalizer(() => removeDaemonFile(home, token));
  yield* writeDaemonFile(home, { pid: process.pid, port, token });
  yield* Console.log(`pico-daemon ready 127.0.0.1:${port}`);
  return yield* Effect.never;
}).pipe(Effect.scoped);
