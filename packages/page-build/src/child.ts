// Builds one page for index.ts, in a process of its own, as Bun.build cannot be stopped.
import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import { bundle } from "./bundle.ts";
import { type Outcome, Outcome as OutcomeJson, type Failed, Request } from "./request.ts";
import type { Shell } from "./shell.ts";
import { written } from "./written.ts";

type Shells = { readonly desktop: Shell; readonly phone: Shell };

// The umask pico was started with may take the owner's own bits.
process.umask(0o077);

const built = (request: Request, shells: Shells) =>
  Effect.gen(function* () {
    const { out: root, release } = request;
    const failed: Array<Failed> = [];
    while (true) {
      const plugins = request.plugins.filter(
        ({ package: pkg }) => !failed.some((each) => each.package === pkg),
      );
      // Side by side, as the same plugins go in each shell's page, and one that builds in neither is off.
      const pages = yield* Effect.result(
        Effect.all(
          {
            desktop: bundle({ release, root, plugins, shell: shells.desktop }),
            phone: bundle({ release, root, plugins, shell: shells.phone }),
          },
          { concurrency: 2 },
        ),
      );
      if (Result.isSuccess(pages)) {
        const { desktop, phone } = pages.success;
        const id = yield* written(
          { ...request, plugins },
          {
            desktop: { shell: shells.desktop, bundle: desktop },
            phone: { shell: shells.phone, bundle: phone },
          },
        );
        return { _tag: "Built", id, failed } satisfies Outcome;
      }
      const { problem } = pages.failure;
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
  const shellOf = (dir: string): Promise<{ readonly default: Shell }> =>
    import(`${request.release}/plugins/ui/${dir}/src/shell.ts`);
  const [desktop, phone] = yield* Effect.promise(() =>
    Promise.all([shellOf("desktop"), shellOf("mobile")]),
  );
  const outcome = yield* Schema.encodeEffect(OutcomeJson)(
    yield* built(request, { desktop: desktop.default, phone: phone.default }),
  );
  const fs = yield* FileSystem.FileSystem;
  yield* fs.writeFileString(`${request.out}/result.json`, outcome);
}).pipe(Effect.provide(BunServices.layer));

await Effect.runPromise(program);
