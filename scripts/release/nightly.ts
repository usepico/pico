import { spawnSync } from "node:child_process";
import { createHash } from "node:crypto";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newestVersion } from "./published.ts";

const installers = ["install.sh", "install.ps1"] as const;
const placeholder = "Updating to the newest version.";

const gh = (args: ReadonlyArray<string>) =>
  spawnSync("gh", args, { encoding: "utf8", maxBuffer: 1024 ** 3 });

const run = (args: ReadonlyArray<string>): string => {
  const result = gh(args);
  if (result.status !== 0) throw new Error(`gh ${args.join(" ")} failed: ${result.stderr.trim()}`);
  return result.stdout;
};

interface ReleaseView {
  readonly isDraft: boolean;
  readonly name: string;
  readonly body: string;
  readonly assets: ReadonlyArray<{ readonly name: string }>;
}

const view = (tag: string): ReleaseView | undefined => {
  const result = gh(["release", "view", tag, "--json", "isDraft,name,body,assets"]);
  if (result.status === 0) return JSON.parse(result.stdout) as ReleaseView;
  if (/release not found/u.test(result.stderr)) return undefined;
  throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
};

const sha256 = (path: string) => createHash("sha256").update(readFileSync(path)).digest("hex");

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
  const source = view(version);
  const needed = [
    ...installers,
    ...["darwin-arm64", "windows-x64"].flatMap((target) => [
      `pico-${version}-${target}.tar.gz`,
      `pico-${version}-${target}.tar.gz.sha256`,
    ]),
  ];
  const missing = needed.filter((name) => !source?.assets.some((asset) => asset.name === name));
  if (source === undefined || source.isDraft || missing.length > 0)
    throw new Error(
      `${version} is not fully published (${source === undefined ? "no release" : source.isDraft ? "a draft" : `missing ${missing.join(", ")}`}), so nightly stays where it is`,
    );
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
        placeholder,
      ]);
    } else {
      for (const name of installers) {
        const current = join(work, `current-${name}`);
        const held = nightly.assets.some((asset) => asset.name === name);
        if (held) run(["release", "download", "nightly", "-p", name, "-O", current, "--clobber"]);
        if (!held || sha256(current) !== sha256(join(work, name)))
          run(["release", "upload", "nightly", join(work, name), "--clobber"]);
      }
    }
    const wanted = notes(repo, version);
    if (
      nightly === undefined ||
      nightly.body.replaceAll("\r\n", "\n") !== wanted ||
      nightly.name !== "Nightly"
    )
      run(["release", "edit", "nightly", "--title", "Nightly", "--notes", wanted]);
    console.log(`nightly installs ${version}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

main();
