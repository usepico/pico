// Runs pico/files on a real kernel with the real pico/transcript, pico/models, whose requests a
// fetch double of Anthropic's endpoint answers, pico/loop and pico/tools. A scripted model reads a
// file, edits it with the tag the read showed and writes a new file; the demo prints what the model
// reads back after each call, the tool-result entries the session stores, and the files on disk.
import { hashlineFileHash } from "@oh-my-pi/pi-natives";
import * as Console from "effect/Console";
import * as Effect from "effect/Effect";
import * as Formatter from "effect/Formatter";
import type { Entry } from "@pico/plugin-transcript/api";
import { called, resultsIn, said } from "./fake-anthropic.ts";
import { askAndWait, readText, tempDir, withFiles, writeText } from "./files.ts";

const shown = ({ seq, kind, data }: Entry) => `  ${seq} ${kind} ${Formatter.formatJson(data)}`;

const main = Effect.gen(function* () {
  const dir = yield* tempDir;
  const cwd = `${dir}/proj`;
  const before = "export const greet = (name: string) =>\n  `hello ${name}`;\n";
  yield* writeText(`${cwd}/src/greet.ts`, before);
  const patch = `[src/greet.ts#${hashlineFileHash(before)}]\nPUT 2.=2:\n+  \`hi ${"${name}"}\`;\n`;
  const calls: ReadonlyArray<readonly [string, unknown]> = [
    ["read", { path: "src/greet.ts" }],
    ["edit", { input: patch }],
    ["write", { path: "notes/todo.md", content: "- say hi\n" }],
  ];
  yield* Console.log(`session cwd ${cwd}; src/greet.ts holds:\n${before}`);
  yield* Console.log("the scripted model calls, one per reply:");
  for (const [name, input] of calls) yield* Console.log(`  ${name} ${Formatter.formatJson(input)}`);
  const { result: entries, bodies } = yield* withFiles(dir, askAndWait("tidy greet", cwd), [
    ...calls.map(([name, input], at) => [called(`call_${at + 1}`, name, input)]),
    [said("done")],
  ]);
  for (const [at, body] of bodies.slice(1).entries())
    yield* Console.log(
      `\nrequest ${at + 2} carries the result of call_${at + 1}:\n${resultsIn(body).at(-1)?.text}`,
    );
  yield* Console.log("\nthe tool-result entries the session stores:");
  yield* Console.log(
    entries
      .filter(({ kind }) => kind === "tool-result")
      .map(shown)
      .join("\n"),
  );
  yield* Console.log(`\nsrc/greet.ts now:\n${yield* readText(`${cwd}/src/greet.ts`)}`);
  yield* Console.log(`notes/todo.md now:\n${yield* readText(`${cwd}/notes/todo.md`)}`);
}).pipe(Effect.scoped);

await Effect.runPromise(main);
