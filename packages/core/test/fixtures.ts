import * as BunFileSystem from "@effect/platform-bun/BunFileSystem";
import type * as Clock from "effect/Clock";
import * as Effect from "effect/Effect";
import * as FileSystem from "effect/FileSystem";
import { Entry, InputId, PluginId, type Seq, SessionId } from "@pico/plugin-api";

export const t0 = 1767225600000;
export const sentBy = PluginId.make("test/probe");

export const ulid = (tag: string) => `01J${tag.padStart(23, "0")}`;
export const sessionId = (tag: string) => SessionId.make(ulid(tag));
export const input = (tag: string, text: string) => ({ id: InputId.make(ulid(tag)), text });
export const inputEntry = (
  seq: Seq,
  session: SessionId,
  at: number,
  tag: string,
  text: string,
): Entry => ({
  seq,
  session,
  at,
  kind: "input",
  data: { ...input(tag, text), from: sentBy },
});

export const inputsOf = (entries: ReadonlyArray<Entry>) =>
  entries.filter((entry) => entry.kind === "input");

export const tempDir = Effect.gen(function* () {
  const fs = yield* FileSystem.FileSystem;
  return yield* fs.makeTempDirectoryScoped();
}).pipe(Effect.provide(BunFileSystem.layer));

export const tempFile = Effect.map(tempDir, (dir) => `${dir}/pico.db`);

export const withMillis = (
  real: Clock.Clock,
  currentTimeMillis: Effect.Effect<number>,
): Clock.Clock => ({
  currentTimeMillisUnsafe: () => real.currentTimeMillisUnsafe(),
  currentTimeMillis,
  currentTimeNanosUnsafe: () => real.currentTimeNanosUnsafe(),
  currentTimeNanos: real.currentTimeNanos,
  monotonicTimeNanosUnsafe: () => real.monotonicTimeNanosUnsafe(),
  monotonicTimeNanos: real.monotonicTimeNanos,
  sleep: (duration) => real.sleep(duration),
});
