import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { packageRelease } from "../release-package.ts";
import { launcherStub, picoStub, tempDir, written } from "./release-stubs.ts";

export const repo = "example/pico";

export const packaged = (
  version: string,
  markers: ReadonlyArray<string> = [],
  pico = `${picoStub}# ${version}\n`,
) => {
  const root = tempDir();
  mkdirSync(join(root, "binaries"));
  written(join(root, "binaries", "usepico"), pico);
  written(join(root, "binaries", "pico-launcher"), `${launcherStub}# ${version}\n`);
  const release = join(root, "stage", "release");
  mkdirSync(release, { recursive: true });
  writeFileSync(join(release, "release.json"), `{"version":"${version}","commit":"abc"}\n`);
  for (const marker of markers) writeFileSync(join(release, marker), "");
  const executables = join(root, "stage", "app", "pico.app", "Contents", "MacOS");
  mkdirSync(executables, { recursive: true });
  writeFileSync(join(executables, "pico"), "");
  writeFileSync(join(root, "stage", "app", "pico.app", "Contents", "version"), `${version}\n`);
  const out = join(root, "out");
  const { archive } = packageRelease({
    target: "darwin-arm64",
    stage: join(root, "stage"),
    binaries: join(root, "binaries"),
    version,
    repo,
    out,
  });
  return { out, archive, version };
};
