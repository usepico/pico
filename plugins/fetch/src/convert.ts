import * as BunServices from "@effect/platform-bun/BunServices";
import * as Effect from "effect/Effect";
import * as ChildProcess from "effect/process/ChildProcess";
import * as ChildProcessSpawner from "effect/process/ChildProcessSpawner";
import * as Stream from "effect/Stream";
import { bytesWithin } from "./bytes.ts";
import { conversionLimit as limit, overConversionLimit } from "./limits.ts";
import { firstSentence, Refused } from "./refused.ts";

const results = {
  html: { failed: "HTML could not be converted to markdown", raw: "the HTML" },
  json: { failed: "JSON could not be indented", raw: "the JSON as sent" },
};

export const converted = (
  program: string,
  kind: "html" | "json",
  start: URL,
  url: URL,
  source: Uint8Array,
) => {
  const { failed, raw } = results[kind];
  const whose = url === start ? "its" : `it redirected to ${url.href}, whose`;
  const refused = (why: string) =>
    new Refused({ why: `${whose} ${failed}: ${why}. Give raw=true to read ${raw}` });
  return Effect.gen(function* () {
    const { stdout, stderr, exitStatus } = yield* ChildProcessSpawner.ChildProcessSpawner.use(
      (spawner) =>
        spawner.spawn(
          ChildProcess.make(process.execPath, [program, kind, url.href, String(process.pid)], {
            // A compiled pico-runtime runs a program as bun does.
            env: { BUN_BE_BUN: "1" },
            cwd: "/",
            stdin: Stream.make(source),
            killSignal: "SIGKILL",
          }),
        ),
    );
    const [text, error, status] = yield* Effect.all(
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
    return text;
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
