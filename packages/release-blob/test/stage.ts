// @effect-diagnostics nodeBuiltinImport:off
import { chmodSync, mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";

export const tempDir = (): string => mkdtempSync(join(tmpdir(), "release-blob-"));

export const writeFile = (path: string, text: string, mode = 0o644): void => {
  mkdirSync(join(path, ".."), { recursive: true });
  writeFileSync(path, text);
  chmodSync(path, mode);
};

// A stage like a release's: a folder with files of two modes, an empty folder, a file twice, links to a folder, to a file,
// to nothing, and one back up to its own folder.
export const makeStage = (stage: string): void => {
  writeFile(join(stage, "release", "bin", "bun"), "#!bun\n".repeat(500), 0o755);
  writeFile(join(stage, "release", "lib", "a.js"), "export const a = 1;\n".repeat(50));
  writeFile(join(stage, "release", "lib", "copy-of-a.js"), "export const a = 1;\n".repeat(50));
  writeFile(join(stage, "release", "lib", "b.js"), "export const b = 2;\n".repeat(50));
  writeFile(join(stage, "release", "lib", "empty.txt"), "");
  writeFile(join(stage, "release", "read-only.txt"), "fixed\n", 0o444);
  mkdirSync(join(stage, "release", "empty-folder"), { mode: 0o750 });
  chmodSync(join(stage, "release", "empty-folder"), 0o750);
  symlinkSync("lib", join(stage, "release", "libs"), "dir");
  symlinkSync("lib/a.js", join(stage, "release", "a-link.js"), "file");
  symlinkSync("does-not-exist", join(stage, "release", "dangling"), "file");
  symlinkSync("..", join(stage, "release", "lib", "up"), "dir");
  writeFile(join(stage, "app", "main.js"), "console.log('app');\n".repeat(40));
};
