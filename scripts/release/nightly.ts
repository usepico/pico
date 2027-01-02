import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { installers } from "./assets.ts";
import { requireComplete, run, uploaded, view } from "./gh.ts";
import { newestVersion } from "./published.ts";

const notes = (repo: string, version: string) => {
  const url = `https://github.com/${repo}/releases/download/nightly`;
  return [
    `Installs [${version}](https://github.com/${repo}/releases/tag/${version}).`,
    `Install or upgrade on macOS (Apple silicon): \`curl -fsSL ${url}/install.sh | sh\``,
    `Install or upgrade on Windows (x64, with Developer Mode on), in PowerShell: \`irm ${url}/install.ps1 | iex\``,
  ].join("\n\n");
};

const main = () => {
  const repo = process.env.GH_REPO;
  if (repo === undefined) throw new Error("GH_REPO is not set");
  const version = newestVersion(readFileSync(0, "utf8").split("\n"));
  if (version === undefined) throw new Error("no version tag on standard input");
  requireComplete(version, "nightly");
  const work = mkdtempSync(join(tmpdir(), "nightly-"));
  try {
    run([
      "release",
      "download",
      version,
      ...installers.flatMap((name) => ["-p", name]),
      "-D",
      work,
    ]);
    const files = installers.map((name) => join(work, name));
    const wanted = notes(repo, version);
    const nightly = view("nightly");
    if (nightly === undefined) {
      run([
        "release",
        "create",
        "nightly",
        ...files,
        "--prerelease",
        "--latest=false",
        "--title",
        "Nightly",
        "--notes",
        wanted,
      ]);
    } else {
      for (const name of installers) {
        const held = uploaded(nightly, name);
        const file = join(work, name);
        const digest = `sha256:${createHash("sha256").update(readFileSync(file)).digest("hex")}`;
        if (held === undefined || held.digest !== digest)
          run(["release", "upload", "nightly", file, "--clobber"]);
      }
      if (nightly.body.replaceAll("\r\n", "\n") !== wanted || nightly.name !== "Nightly")
        run(["release", "edit", "nightly", "--title", "Nightly", "--notes", wanted]);
      if (nightly.isDraft)
        run(["release", "edit", "nightly", "--draft=false", "--prerelease", "--latest=false"]);
    }
    console.log(`nightly installs ${version}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

main();
