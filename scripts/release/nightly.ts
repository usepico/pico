import { createHash } from "node:crypto";
import { spawnSync } from "node:child_process";
import { mkdtempSync, readFileSync, rmSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { newestVersion } from "./published.ts";

const installers = ["install.sh", "install.ps1"] as const;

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
  readonly assets: ReadonlyArray<{
    readonly name: string;
    readonly state: string;
    readonly digest: string | null;
  }>;
}

const view = (tag: string): ReleaseView | undefined => {
  const result = gh(["release", "view", tag, "--json", "isDraft,name,body,assets"]);
  if (result.status === 0) return JSON.parse(result.stdout) as ReleaseView;
  if (/release not found/u.test(result.stderr)) return undefined;
  throw new Error(`gh release view ${tag} failed: ${result.stderr.trim()}`);
};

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
  const uploaded = (release: ReleaseView | undefined, name: string) =>
    release?.assets.find((asset) => asset.name === name && asset.state === "uploaded");
  const missing = needed.filter((name) => uploaded(source, name) === undefined);
  if (source === undefined || source.isDraft || missing.length > 0)
    throw new Error(
      `${version} is not fully published (${source === undefined ? "no release" : source.isDraft ? "a draft" : `missing or unfinished ${missing.join(", ")}`}), so nightly stays where it is`,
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
