import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { chmodSync, copyFileSync, mkdirSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { parseArgs } from "node:util";
import { publishedVersionPattern } from "./release/published.ts";

const usage =
  "usage: bun scripts/release-package.ts --stage <dir with release/> --binaries <dir> --version <version> --repo <owner/name> --out <dir>";

export interface Packaged {
  readonly archive: string;
  readonly sha256: string;
}

// Packs bin/ (the launcher's two binaries) and release/ from stage into out, beside the archive's sha256
// and the install.sh that installs exactly that archive.
export const packageRelease = (options: {
  readonly stage: string;
  readonly binaries: string;
  readonly version: string;
  readonly repo: string;
  readonly out: string;
}): Packaged => {
  const { stage, binaries, version, repo, out } = options;
  if (!publishedVersionPattern.test(version))
    throw new Error(`${version} is not a version of the form YYYY.MMDD.N`);
  const built = (
    JSON.parse(readFileSync(join(stage, "release", "release.json"), "utf8")) as {
      readonly version: string;
    }
  ).version;
  if (built !== version)
    throw new Error(`${join(stage, "release")} is version ${built}, not ${version}`);
  mkdirSync(join(stage, "bin"), { recursive: true });
  for (const name of ["pico", "pico-launcher"]) {
    copyFileSync(join(binaries, name), join(stage, "bin", name));
    chmodSync(join(stage, "bin", name), 0o755);
  }
  mkdirSync(out, { recursive: true });
  const asset = `pico-${version}-darwin-arm64.tar.gz`;
  const archive = join(out, asset);
  const tar = spawnSync("tar", ["-czf", archive, "-C", stage, "bin", "release"], {
    env: { ...process.env, COPYFILE_DISABLE: "1" },
    stdio: ["ignore", "inherit", "inherit"],
  });
  if (tar.status !== 0) throw new Error(`tar could not write ${archive}`);
  const sha256 = createHash("sha256").update(readFileSync(archive)).digest("hex");
  writeFileSync(`${archive}.sha256`, `${sha256}  ${asset}\n`);
  const template = readFileSync(join(import.meta.dirname, "release", "install.sh"), "utf8");
  writeFileSync(
    join(out, "install.sh"),
    template.replace("@version@", version).replace("@sha256@", sha256).replace("@repo@", repo),
    { mode: 0o755 },
  );
  return { archive, sha256 };
};

if (import.meta.main) {
  const { values } = parseArgs({
    options: {
      stage: { type: "string" },
      binaries: { type: "string" },
      version: { type: "string" },
      repo: { type: "string" },
      out: { type: "string" },
    },
  });
  const { stage, binaries, version, repo, out } = values;
  if (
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
    stage: resolve(stage),
    binaries: resolve(binaries),
    version,
    repo,
    out: resolve(out),
  });
  console.log(`${sha256}  ${archive}`);
}
