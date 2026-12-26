import { expect, it } from "vitest";

// In a process of its own, as vitest replaces import() with one that knows no blob: URL.
it("runs a bundle's text as a module and answers its exports", () => {
  const { stdout, stderr } = Bun.spawnSync(
    [
      process.execPath,
      "-e",
      `import * as Effect from "effect/Effect";
import { importInPage } from "@usepico/ui-page/browser";
const answer = await Effect.runPromise(importInPage("export default 'ran';"));
const failure = await Effect.runPromise(Effect.flip(importInPage("throw new Error('boom');")));
console.log(answer.default, "|", failure);`,
    ],
    { cwd: import.meta.dirname },
  );
  expect([stdout.toString(), stderr.toString()]).toStrictEqual(["ran | Error: boom\n", ""]);
});
