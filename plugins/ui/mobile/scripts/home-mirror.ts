import { readFile, rename, rm, writeFile } from "node:fs/promises";
import { setTimeout } from "node:timers/promises";
import * as Predicate from "effect/Predicate";
import * as Schema from "effect/Schema";
import { HomeFile } from "../src/home-file.ts";

const codeOf = (error: unknown) =>
  Predicate.hasProperty(error, "code") && Predicate.isString(error.code) ? error.code : "EUNKNOWN";

const read = (path: string) =>
  readFile(path, "utf8").then(
    (text) => ({ _tag: "Read", text }) as const,
    (error: unknown) => ({ _tag: "Failed", code: codeOf(error) }) as const,
  );

// Brings the app's home file up to date with the server.json in serverDir. The app reads the old file or
// the whole new one.
export const mirrorHome = async (serverDir: string, file: string) => {
  const text = Schema.encodeSync(HomeFile)({
    serverDir,
    serverJson: await read(`${serverDir}/server.json`),
  });
  const held = await read(file);
  if (held._tag === "Read" && held.text === text) return;
  const temp = `${file}.new`;
  await writeFile(temp, text, { mode: 0o600 });
  await rename(temp, file);
};

// Keeps the app's home file up to date until stopped, and then removes it: an app that finds one runs on
// that home and not on the pico it is paired with.
export const mirrorHomeUntil = async (stopped: AbortSignal, serverDir: string, file: string) => {
  try {
    while (!stopped.aborted) {
      await mirrorHome(serverDir, file);
      await setTimeout(500, undefined, { signal: stopped }).catch(() => {});
    }
  } finally {
    await rm(file, { force: true });
  }
};
