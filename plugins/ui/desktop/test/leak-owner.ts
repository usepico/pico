// Opens the app the way a desktop test does, then prints "stuck" once Electron's main thread
// no longer answers, and waits to be killed by electron-owner.large.test.ts.
import * as Effect from "effect/Effect";
import { envWith, openApp } from "./electron.ts";

const [dir, home, userData] = process.argv.slice(2);
if (dir === undefined || home === undefined || userData === undefined)
  throw new Error("usage: leak-owner.ts <built app dir> <home> <user data dir>");

await Effect.runPromise(
  Effect.scoped(
    Effect.gen(function* () {
      const { app } = yield* openApp(dir, { userData, args: ["--home", home], env: envWith(home) });
      yield* Effect.promise(() =>
        app.evaluate(
          () =>
            void setImmediate(() => {
              for (;;);
            }),
        ),
      );
      for (;;) {
        const answered = yield* Effect.promise(() =>
          Promise.race([app.evaluate(() => true), Bun.sleep(1000).then(() => false)]),
        );
        if (!answered) break;
        yield* Effect.sleep("100 millis");
      }
      process.stdout.write("stuck\n");
      return yield* Effect.never;
    }),
  ),
);
