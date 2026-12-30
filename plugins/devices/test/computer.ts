// @effect-diagnostics nodeBuiltinImport:off
import { chmod, mkdir, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import * as Effect from "effect/Effect";

// One folder for every test of this process, so that a runtime that remembers where it found scutil finds
// the next one in the same place.
const dir = join(tmpdir(), `pico-fake-scutil-${process.pid}`);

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
        await rm(join(dir, "scutil"), { force: true });
      }),
  );
