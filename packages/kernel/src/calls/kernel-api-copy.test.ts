import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import { describe, expect, it } from "@effect/vitest";
import * as Cause from "effect/Cause";
import * as Deferred from "effect/Deferred";
import * as Effect from "effect/Effect";
import * as Exit from "effect/Exit";
import * as FileSystem from "effect/FileSystem";
import * as Option from "effect/Option";
import * as Stream from "effect/Stream";
import { ActionFailed, Kernel, KernelApi, Plugin } from "@usepico/kernel-api";
import { DriverApi, drive, forkOnStart } from "../../test/drive.ts";
import { errors } from "../../test/errors.ts";
import { type Definition, entry, type Lines } from "../../test/plugins.ts";

type Copied = typeof import("../../test/copied.ts");

// The plugin bundled with its own copies of kernel-api and effect, as a plugin on disk is.
const bundled = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  const outdir = yield* fs.makeTempDirectoryScoped();
  const build = yield* Effect.promise(() =>
    Bun.build({
      entrypoints: [`${import.meta.dirname}/../../test/copied.ts`],
      target: "bun",
      format: "esm",
      outdir,
    }),
  );
  const [bundle] = build.outputs;
  if (bundle === undefined) return yield* Effect.die("bundling the plugin made no file");
  return yield* Effect.promise((): Promise<Copied> => import(bundle.path));
}).pipe(Effect.scoped, Effect.provide(BunFileSystem.layer));

const collected = <A, R>(stream: Stream.Stream<A, ActionFailed, R>) =>
  Effect.map(Effect.exit(Stream.runCollect(stream)), (exit) =>
    Exit.isSuccess(exit)
      ? exit.value
      : Option.match(Cause.findErrorOption(exit.cause), {
          onNone: () => "a defect",
          onSome: ({ reason }) => ({ [reason._tag]: reason.message }),
        }),
  );

const unexpected = (name: string) => ({
  _tag: "Failure",
  code: "failed",
  message: `test/copied/${name} failed with an unexpected error; the details are in pico's log`,
});

describe("a plugin bundled with its own copy of kernel-api", () => {
  it.effect(
    "fails a call or a stream with the message of its own ActionFailed, and any other failure, even one tagged ActionFailed, is unexpected",
    () =>
      Effect.gen(function* () {
        const copied = yield* bundled;
        expect(copied.ActionFailed.failed("x")).not.toBeInstanceOf(ActionFailed);
        const { actions } = copied.CopiedApi;
        const done = yield* Deferred.make<unknown>();
        const driver = Plugin.define(DriverApi, {
          requires: [KernelApi],
          setup: forkOnStart(
            Effect.flatMap(
              Effect.all({
                calls: Effect.forEach(
                  ["add", "deny", "plain", "malformed", "impostor", "error"] as const,
                  (name) => Kernel.call(actions[name].name, {}),
                ),
                gate: collected(Stream.unwrap(Kernel.subscribe(actions.gate.name, {}))),
                feed: collected(Stream.unwrap(Kernel.subscribe(actions.feed.name, {}))),
              }),
              (all) => Deferred.succeed(done, all),
            ),
          ),
        });
        const logs: Lines = [];
        const all = yield* drive(
          [entry(copied.default as unknown as Definition), entry(driver)],
          done,
        ).pipe(Effect.provide(errors(logs)));
        expect(all).toStrictEqual({
          calls: [
            { _tag: "Failure", code: "failed", message: "quota exceeded" },
            { _tag: "Failure", code: "failed", message: "not yours" },
            { _tag: "Failure", code: "failed", message: "plain" },
            unexpected("malformed"),
            unexpected("impostor"),
            unexpected("error"),
          ],
          gate: { Failed: "gate closed" },
          feed: { Failed: "feed broke" },
        });
        expect(logs).toHaveLength(3);
      }),
  );
});
