import { afterAll, expect, it } from "@effect/vitest";
import {
  existsSync,
  mkdtempSync,
  readFileSync,
  realpathSync,
  rmSync,
  statSync,
  writeFileSync,
} from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { keptPreload } from "@usepico/ui-desktop/kept-preload";

const root = mkdtempSync(join(realpathSync(tmpdir()), "kept-preload-"));
afterAll(() => rmSync(root, { recursive: true, force: true }));

it("keeps a copy of the script per content, leaves the copy of another window code in place, and does not write a copy that is there", async () => {
  const into = join(root, "preload");
  const source = (text: string) => {
    const path = join(root, `${text}.cjs`);
    writeFileSync(path, text);
    return path;
  };
  const first = await keptPreload(source("first"), into);
  const second = await keptPreload(source("second"), into);
  expect([readFileSync(first, "utf8"), readFileSync(second, "utf8")]).toStrictEqual([
    "first",
    "second",
  ]);
  expect(existsSync(first)).toBe(true);
  const written = statSync(first).ino;
  expect(await keptPreload(source("first"), into)).toBe(first);
  expect(statSync(first).ino).toBe(written);
});
