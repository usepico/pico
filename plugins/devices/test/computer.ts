// @effect-diagnostics nodeBuiltinImport:off
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { join } from "node:path";
import * as Effect from "effect/Effect";

// One folder for every test of this process, under the checkout's node_modules because a temporary directory
// may be mounted so that nothing in it runs, as /dev/shm is on CI, and because other tests list the top of the
// working directory and must not see it.
const dir = join(process.cwd(), "node_modules", `.fake-scutil-${process.pid}`);

// Makes this process a computer of the given platform whose scutil is the script given, or has none, until
// the scope closes. Nothing else is on the PATH.
export const computer = (platform: NodeJS.Platform, scutil: string | undefined) =>
  Effect.acquireRelease(
    Effect.promise(async () => {
      const before = {
        path: process.env["PATH"],
        platform: Object.getOwnPropertyDescriptor(process, "platform"),
      };
      await mkdir(dir, { recursive: true });
      if (scutil !== undefined) {
        await writeFile(join(dir, "scutil"), `#!/bin/sh\n${scutil}\n`);
        await chmod(join(dir, "scutil"), 0o755);
      }
      process.env["PATH"] = dir;
      Object.defineProperty(process, "platform", { value: platform });
      return before;
    }),
    (before) =>
      Effect.promise(async () => {
        process.env["PATH"] = before.path;
        if (before.platform !== undefined)
          Object.defineProperty(process, "platform", before.platform);
        await rm(dir, { recursive: true, force: true });
      }),
  );
