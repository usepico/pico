import * as Toml from "effect/encoding/Toml";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import * as Path from "effect/Path";
import * as Option from "effect/Option";
import type * as PlatformError from "effect/PlatformError";
import * as Result from "effect/Result";
import * as Schema from "effect/Schema";
import * as Semaphore from "effect/Semaphore";
import type { BadConfig } from "../bad-config.ts";
import { userDir } from "../home.ts";
import { picoTomlOf, readPicoToml } from "../pico-toml.ts";
import { setEnabled } from "./edit.ts";
import { isChosenOn } from "../plan.ts";
import type { Report } from "../report.ts";

export class SwitchRefused extends Schema.TaggedError<
  SwitchRefused,
  { readonly brand: unique symbol }
>()("SwitchRefused", { message: Schema.String }) {}

export interface SwitchRow {
  readonly package: string;
  readonly name: string | undefined;
  readonly requires: ReadonlyArray<string> | undefined;
  readonly enabled: boolean;
  readonly enabledAtStart: boolean;
}

export interface Switching {
  readonly switches: Effect.Effect<ReadonlyArray<SwitchRow>, BadConfig>;
  readonly switch: (
    changes: Readonly<Record<string, boolean>>,
  ) => Effect.Effect<void, SwitchRefused>;
}

const isNotFound = (error: PlatformError.PlatformError) => error.reason._tag === "NotFound";

// Two calls at once each read the file after the other's rename.
const oneAtATime = Semaphore.makeUnsafe(1);

export const switching = (home: string, report: Report["Service"]) =>
  Effect.gen(function* () {
    const fs = yield* FileSystem.FileSystem;
    const path = yield* Path.Path;
    const file = `${userDir(home)}/pico.toml`;
    const refuse = (message: string) => Effect.fail(new SwitchRefused({ message }));
    const failedToWrite = (error: { readonly message: string }) =>
      refuse(`failed to write ${file}: ${error.message}`);

    const readFailed = (error: { readonly message: string }) =>
      refuse(`failed to read ${file}: ${error.message}`);

    // The file a write must change, as the system resolves it, with its mode and bytes. Without a pico.toml it is a new file.
    const currentFile = Effect.gen(function* () {
      const real = yield* fs.realPath(file).pipe(
        Effect.asSome,
        Effect.catchIf(isNotFound, () => Effect.succeed(Option.none<string>())),
        Effect.catch(readFailed),
      );
      if (Option.isSome(real)) {
        const info = yield* fs.stat(real.value).pipe(Effect.catch(readFailed));
        const bytes = yield* fs.readFile(real.value).pipe(Effect.catch(readFailed));
        return { path: real.value, mode: info.mode & 0o7777, bytes };
      }
      const link = yield* fs.readLink(file).pipe(
        Effect.asSome,
        Effect.catchIf(isNotFound, () => Effect.succeed(Option.none<string>())),
        Effect.catch(readFailed),
      );
      if (Option.isSome(link))
        return yield* refuse(`${file} is a link to a file that does not exist`);
      return { path: file, mode: 0o600, bytes: new Uint8Array() };
    });

    const apply = (changes: Readonly<Record<string, boolean>>) =>
      Effect.gen(function* () {
        const unknown = Object.keys(changes).filter(
          (pkg) => !report.switches.some((one) => one.package === pkg),
        );
        if (unknown.length > 0)
          return yield* refuse(
            `no plugin has the package ${unknown.map((pkg) => `"${pkg}"`).join(", ")}`,
          );
        const current = yield* currentFile;
        const decoded = yield* Effect.try({
          try: () =>
            new TextDecoder("utf-8", { fatal: true, ignoreBOM: true }).decode(current.bytes),
          catch: () => new SwitchRefused({ message: `${file} is not valid UTF-8` }),
        });
        const raw = Toml.parse(decoded);
        if (Result.isFailure(raw))
          return yield* refuse(`failed to parse ${file}: ${raw.failure.message}`);
        const shape = picoTomlOf(file, raw.success);
        if (Result.isFailure(shape))
          return yield* refuse(`failed to parse ${file}: ${shape.failure.message}`);
        const edited = setEnabled(decoded, raw.success, changes);
        if (Result.isFailure(edited))
          return yield* refuse(
            `cannot change enabled for "${edited.failure}" in ${file}; edit the file by hand`,
          );
        if (edited.success === decoded) return;
        const out = new TextEncoder().encode(edited.success);
        const { path: target, mode } = current;
        const partial = `${path.dirname(target)}/.${path.basename(target)}.${crypto.randomUUID()}.tmp`;
        yield* Effect.gen(function* () {
          yield* fs.makeDirectory(path.dirname(target), { recursive: true });
          yield* fs.writeFile(partial, out, { mode });
          yield* fs.chmod(partial, mode);
          yield* fs.rename(partial, target);
        }).pipe(
          Effect.tapError(() => fs.remove(partial, { force: true }).pipe(Effect.ignore)),
          Effect.catch(failedToWrite),
        );
      });

    return {
      switches: Effect.map(
        Effect.provideService(readPicoToml(file), FileSystem.FileSystem, fs),
        (toml): ReadonlyArray<SwitchRow> =>
          report.switches.map(({ defaultEnabled, ...one }) => ({
            ...one,
            enabled: isChosenOn(toml.plugins.get(one.package) ?? {}, defaultEnabled),
          })),
      ),
      // Once it holds the permit the call runs to its end: an interrupt would free the permit while a rename may
      // still land over a later call's.
      switch: (changes) => oneAtATime.withPermits(1)(Effect.uninterruptible(apply(changes))),
    } satisfies Switching;
  });
