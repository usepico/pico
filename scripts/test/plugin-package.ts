import { mkdirSync, mkdtempSync, symlinkSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { dirname, join } from "node:path";

export const repo = join(import.meta.dirname, "..", "..");
export const fixtures = join(repo, "packages", "host", "test", "fixtures");

export const roots: string[] = [];

export const out = () => {
  const root = mkdtempSync(join(tmpdir(), "build-plugin-"));
  roots.push(root);
  return root;
};

// A plugin package in a temporary directory whose @usepico/kernel-api is this repo's, as is its effect
// unless the caller names another copy.
export const tempPackage = (
  files: Record<string, string>,
  effect = join(repo, "node_modules", "effect"),
) => {
  const dir = out();
  for (const [path, content] of Object.entries(files)) {
    mkdirSync(dirname(join(dir, path)), { recursive: true });
    writeFileSync(join(dir, path), content);
  }
  mkdirSync(join(dir, "node_modules", "@usepico"), { recursive: true });
  symlinkSync(effect, join(dir, "node_modules", "effect"));
  symlinkSync(
    join(repo, "packages", "kernel-api"),
    join(dir, "node_modules", "@usepico", "kernel-api"),
  );
  return dir;
};
