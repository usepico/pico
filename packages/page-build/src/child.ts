// Builds one page for index.ts, in a process of its own: a plugin's Bun macro runs the user's code.
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { bundle } from "./bundle.ts";
import { type Outcome, Outcome as OutcomeJson, type Failed, Request } from "./request.ts";
import type { Shell } from "./shell.ts";
import { written } from "./written.ts";

// The umask pico was started with may take the owner's own bits.
process.umask(0o077);

const built = (request: Request, shell: Shell) =>
  Effect.gen(function* () {
    const { out: root, release } = request;
    const failed: Array<Failed> = [];
    while (true) {
      const plugins = request.plugins.filter(
        ({ package: pkg }) => !failed.some((each) => each.package === pkg),
      );
      const page = yield* Effect.result(bundle({ release, root, plugins, shell }));
      if (Result.isSuccess(page)) {
        const id = yield* written({ ...request, plugins }, shell, page.success);
        return { _tag: "Built", id, failed } satisfies Outcome;
      }
      const { problem } = page.failure;
      const users = plugins.filter(({ from }) => from === "user");
      if (users.length === 0) return { _tag: "NotBuilt", problem } satisfies Outcome;
      // A message may name no plugin, so each is built by itself to find the ones at fault.
      const alone = yield* Effect.forEach(
        users,
        (plugin) =>
          Effect.map(
            Effect.result(bundle({ release, root, plugins: [plugin], shell: undefined })),
            (result) =>
              Result.isFailure(result)
                ? [{ package: plugin.package, reason: result.failure.problem }]
                : [],
          ),
        { concurrency: 4 },
      );
      const found = alone.flat();
      failed.push(
        ...(found.length > 0
          ? found
          : users.map(({ package: pkg }) => ({
              package: pkg,
              reason: `the window's page does not build with it: ${problem}`,
            }))),
      );
    }
  });

const program = Effect.gen(function* () {
  const request = yield* Schema.decodeEffect(Request)(Bun.argv[2] ?? "");
  const module: { readonly default: Shell } = yield* Effect.promise(
    () => import(`${request.release}/plugins/ui/desktop/src/shell.ts`),
  );
  const outcome = yield* Schema.encodeEffect(OutcomeJson)(yield* built(request, module.default));
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${request.out}/result.json`, outcome);
}).pipe(Effect.provide(BunServices.layer));

await Effect.runPromise(program);
// A macro may have left timers or sockets open.
process.exit(0);
