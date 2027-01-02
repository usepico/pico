import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { copyFileSync, existsSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { publishedVersionPattern } from "./release/published.ts";

const usage =
  "usage: bun scripts/release-package.ts --target <darwin-arm64|windows-x64> --stage <dir with release/ and app/> --binaries <dir> --version <version> --repo <owner/name> --out <dir>";

const targets = {
  "darwin-arm64": {
    binaries: ["usepico", "pico-launcher"],
    app: "pico.app",
    installer: "install.sh",
  },
  "windows-x64": {
    binaries: ["usepico.exe", "pico-launcher.exe"],
    app: "pico.exe",
    installer: "install.ps1",
  },
} as const;

export type Target = keyof typeof targets;

export const isTarget = (name: string): name is Target => Object.hasOwn(targets, name);

// Git for Windows puts its own tar first on PATH, and only the system one restores symlinks.
export const tarProgram = () =>
  process.platform === "win32"
    ? join(process.env.SystemRoot ?? "C:\\Windows", "System32", "tar.exe")
    : "tar";

export interface Packaged {
  readonly archive: string;
  readonly sha256: string;
}

export const packageRelease = (options: {
  readonly target: Target;
  readonly stage: string;
  readonly binaries: string;
  readonly version: string;
  readonly repo: string;
  readonly out: string;
}): Packaged => {
  const { target, stage, binaries, version, repo, out } = options;
  const { binaries: names, app, installer } = targets[target];
  if (!publishedVersionPattern.test(version))
    throw new Error(`${version} is not a version of the form YYYY.MMDD.N`);
  const built = (
    JSON.parse(readFileSync(join(stage, "release", "release.json"), "utf8")) as {
      readonly version: string;
    }
  ).version;
  if (built !== version)
    throw new Error(`${join(stage, "release")} is version ${built}, not ${version}`);
  if (!existsSync(join(stage, "app", app)))
    throw new Error(`${join(stage, "app", app)} is missing`);
  mkdirSync(join(stage, "bin"), { recursive: true });
  for (const name of names) {
    copyFileSync(join(binaries, name), join(stage, "bin", name));
  }
  mkdirSync(out, { recursive: true });
  const asset = `pico-${version}-${target}.tar.gz`;
  const archive = join(out, asset);
  const tar = spawnSync(tarProgram(), ["-czf", archive, "-C", stage, "bin", "release", "app"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (tar.status !== 0) throw new Error(`tar could not write ${archive}`);
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${sha256}  ${asset}\n`);
  const template = readFileSync(join(import.meta.dirname, "release", installer), "utf8");
  writeFileSync(
    join(out, installer),
    template.replace("@version@", version).replace("@sha256@", sha256).replace("@repo@", repo),
    { mode: 0o755 },
  );
  return { archive, sha256 };
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      target: { type: "string" },
      stage: { type: "string" },
      binaries: { type: "string" },
      version: { type: "string" },
      repo: { type: "string" },
      out: { type: "string" },
    },
  });
  const { target, stage, binaries, version, repo, out } = values;
  if (
    target === undefined ||
    !isTarget(target) ||
    stage === undefined ||
    binaries === undefined ||
    version === undefined ||
    repo === undefined ||
    out === undefined
  ) {
    console.error(usage);
    process.exit(64);
  }
  const { archive, sha256 } = packageRelease({
    target,
    stage: resolve(stage),
    binaries: resolve(binaries),
    version,
    repo,
    out: resolve(out),
  });
  console.log(`${sha256}  ${archive}`);
}
