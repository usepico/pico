import { mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { requireComplete, run, uploaded, view } from "./gh.ts";
import { compareVersions, newestVersion, publishedVersionPattern } from "./published.ts";

const pointerFile = "version.json";

const notes = (repo: string) =>
  `An installed pico reads ${pointerFile} from this release to learn which version to update to: \`https://github.com/${repo}/releases/download/update/${pointerFile}\`. The release holds nothing else.`;

const versionIn = (text: string): string | undefined => {
  try {
    const { version } = JSON.parse(text) as { readonly version?: unknown };
    return typeof version === "string" && publishedVersionPattern.test(version)
      ? version
      : undefined;
  } catch {
    return undefined;
  }
};

// Points version.json of the release `update` at the newest complete version, and never at an older one than the
// pointer names. It does not touch nightly, so a run without this step leaves the installers as they are.
const main = () => {
  const repo = process.env.GH_REPO;
  if (repo === undefined) throw new Error("GH_REPO is not set");
  const version = newestVersion(readFileSync(0, "utf8").split("\n"));
  if (version === undefined) throw new Error("no version tag on standard input");
  requireComplete(version, "the update pointer");
  const work = mkdtempSync(join(tmpdir(), "pointer-"));
  try {
    const update = view("update");
    const file = join(work, pointerFile);
    let held: string | undefined;
    if (uploaded(update, pointerFile) !== undefined) {
      run(["release", "download", "update", "-p", pointerFile, "-D", work]);
      held = readFileSync(file, "utf8");
      const current = versionIn(held);
      if (current !== undefined && compareVersions(current, version) > 0) {
        console.log(
          `the update pointer names ${current}, which is newer than ${version}, so it stays`,
        );
        return;
      }
    }
    const wanted = JSON.stringify({ version });
    writeFileSync(file, wanted);
    if (update === undefined) {
      run([
        "release",
        "create",
        "update",
        file,
        "--prerelease",
        "--latest=false",
        "--title",
        "Update pointer",
        "--notes",
        notes(repo),
      ]);
    } else {
      if (held !== wanted) run(["release", "upload", "update", file, "--clobber"]);
      if (update.body.replaceAll("\r\n", "\n") !== notes(repo) || update.name !== "Update pointer")
        run(["release", "edit", "update", "--title", "Update pointer", "--notes", notes(repo)]);
      if (update.isDraft)
        run(["release", "edit", "update", "--draft=false", "--prerelease", "--latest=false"]);
    }
    console.log(`the update pointer names ${version}`);
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
};

main();
