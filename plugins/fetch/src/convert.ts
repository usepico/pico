import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { bytesWithin } from "./bytes.ts";
import { conversionLimit as limit, overConversionLimit } from "./limits.ts";
import { firstSentence, Refused } from "./refused.ts";

const program = Bun.fileURLToPath(new URL("./converter/main.ts", import.meta.url));

// Bun reads .env and bunfig.toml from the working directory, here the root of the disk.
const bunFlags = ["--no-env-file", "--config=/dev/null"];
const bunCache = "BUN_RUNTIME_TRANSPILER_CACHE_PATH";

const parted = (output: Uint8Array) => {
  const start = output.indexOf(10) + 1;
  const [length = 0, keptPercent] = new TextDecoder()
    .decode(output.subarray(0, start))
    .split(" ")
    .map(Number);
  const main = output.subarray(start, start + length);
  if (keptPercent === undefined) return { main };
  return { main, whole: { data: output.subarray(start + length), keptPercent } };
};

const results = {
  html: { failed: "HTML could not be converted to markdown", raw: "the HTML" },
  json: { failed: "JSON could not be indented", raw: "the JSON as sent" },
};

export const converted = (kind: "html" | "json", start: URL, url: URL, source: Uint8Array) => {
  const { failed, raw } = results[kind];
  const whose = url === start ? "its" : `it redirected to ${url.href}, whose`;
  const refused = (why: string) =>
    new Refused({ why: `${whose} ${failed}: ${why}. Give raw=true to read ${raw}` });
  return Effect.gen(function* () {
    const { stdout, stderr, exitStatus } = yield* ChildProcessSpawner.ChildProcessSpawner.use(
      (spawner) =>
        spawner.spawn(
          ChildProcess.make(process.execPath, [...bunFlags, program, kind, String(process.pid)], {
            // With no env given, the converter would inherit all of pico's.
            env: { [bunCache]: process.env[bunCache] },
            cwd: "/",
            stdin: Stream.make(new TextEncoder().encode(`${url.href}\n`), source),
            killSignal: "SIGKILL",
          }),
        ),
    );
    const [output, error, status] = yield* Effect.all(
      [
        bytesWithin(stdout, limit.megabytes, () => refused(overConversionLimit)),
        Stream.mkString(Stream.decodeText(stderr)),
        exitStatus,
      ],
      { concurrency: "unbounded" },
    );
    if (status._tag === "Signaled")
      return yield* refused(`the converter was killed by ${status.signal}`);
    if (status.code !== 0) return yield* refused(firstSentence(error));
    return parted(output);
  }).pipe(
    Effect.scoped,
    Effect.timeoutOrElse({
      duration: `${limit.seconds} seconds`,
      orElse: () => refused(`it took over ${limit.seconds} seconds`),
    }),
    Effect.catchTag("PlatformError", ({ message }) => refused(firstSentence(message))),
    Effect.provide(BunServices.layer),
  );
};
