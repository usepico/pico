import { copyFileSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";
import { afterEach, expect, it } from "vitest";

const repo = join(import.meta.dirname, "..");
const roots: string[] = [];

afterEach(() => {
  for (const root of roots.splice(0)) rmSync(root, { recursive: true, force: true });
});

// Runs oxfmt with the repo's .oxfmtrc.json over the given files and returns them as it leaves them.
const format = (files: Record<string, string>): Record<string, string> => {
  const root = mkdtempSync(join(tmpdir(), "oxfmt-rules-"));
  roots.push(root);
  copyFileSync(join(repo, ".oxfmtrc.json"), join(root, ".oxfmtrc.json"));
  for (const [path, text] of Object.entries(files)) {
    mkdirSync(dirname(join(root, path)), { recursive: true });
    writeFileSync(join(root, path), text);
  }
  const result = Bun.spawnSync([join(repo, "node_modules", ".bin", "oxfmt")], { cwd: root });
  expect(result.exitCode).toBe(0);
  return Object.fromEntries(
    Object.keys(files).map((path) => [path, readFileSync(join(root, path), "utf8")]),
  );
};

it("leaves the .md files under a package's src/, which code imports as text, as they are and formats other Markdown", () => {
  const unformatted = "# Heading\nA line right under it.";
  const formatted = "# Heading\n\nA line right under it.\n";
  expect(
    format({
      "plugins/base/src/base.md": unformatted,
      "packages/kernel/src/prompt.md": unformatted,
      "AGENTS.md": unformatted,
      "plugins/base/README.md": unformatted,
    }),
  ).toStrictEqual({
    "plugins/base/src/base.md": unformatted,
    "packages/kernel/src/prompt.md": unformatted,
    "AGENTS.md": formatted,
    "plugins/base/README.md": formatted,
  });
}, 30_000);
