import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Formatter from "effect/Formatter";
import * as Host from "@pico/host";
import { Actions } from "@pico/kernel-api";
import { LoopApi } from "@pico/plugin-loop/api";
import { TranscriptApi } from "@pico/plugin-transcript/api";
import { asUi, fable, S1, tempHome, tomlFile, writeToml } from "./host.ts";

const toml =
  '[plugins."@pico/plugin-tools"]\nenabled = false\n\n[plugins."@acme/todo"]\nlimit = 3\n';

const tree = (home: string) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const paths = yield* fs.readDirectory(home, { recursive: true });
    return paths.toSorted().join("\n");
  }).pipe(Effect.provide(BunFileSystem.layer));

const show = (run: { readonly report: Host.Report["Service"] }) =>
  Console.log(`report:\n${Host.reportText(run.report)}`);

const main = Effect.gen(function* () {
  const home = yield* tempHome;
  yield* writeToml(home, toml);
  yield* Console.log(`# <home>/user/pico.toml\n${toml}`);

  yield* Console.log("# host 1 on <home>");
  const first = yield* asUi(
    home,
    Effect.all({
      created: Actions.call(LoopApi.actions.create, { id: S1, cwd: "/tmp/w", model: fable }),
      listed: Actions.call(TranscriptApi.actions.list, {}),
    }),
  );
  yield* show(first);
  yield* Console.log(
    `pico/loop/create ${Formatter.format({ id: S1, cwd: "/tmp/w", model: fable })}\n  → ${Formatter.format(first.result.created)}`,
  );
  yield* Console.log(`pico/transcript/list {}\n  → ${Formatter.format(first.result.listed)}`);
  yield* Console.log(`\n# files under <home> after host 1 closed\n${yield* tree(home)}`);

  yield* Console.log("\n# host 2 on the same home");
  const second = yield* asUi(home, Actions.call(TranscriptApi.actions.list, {}));
  yield* show(second);
  yield* Console.log(`pico/transcript/list {}\n  → ${Formatter.format(second.result)}`);
  yield* Console.log(`\n# ${tomlFile("<home>")} after both hosts`);
  yield* Console.log(
    new TextDecoder().decode(
      yield* Effect.flatMap(FileSystem.FileSystem, (fs) => fs.readFile(tomlFile(home))).pipe(
        Effect.provide(BunFileSystem.layer),
      ),
    ),
  );
}).pipe(Effect.scoped);

await Effect.runPromise(main);
