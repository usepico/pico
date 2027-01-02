import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach } from "vitest";

export interface FakeRelease {
  isDraft: boolean;
  name: string;
  body: string;
  assets: Record<string, string>;
  starter?: string[];
}

// A stand-in for gh that keeps releases in state.json and appends each write to calls.log.
const fakeGh = `#!/usr/bin/env bun
import { createHash } from "node:crypto";
import { appendFileSync, readFileSync, writeFileSync } from "node:fs";
const dir = process.env.FAKE_DIR;
const state = JSON.parse(readFileSync(dir + "/state.json", "utf8"));
const save = () => writeFileSync(dir + "/state.json", JSON.stringify(state));
const [, , cmd, sub, ...rest] = process.argv;
const flag = (name) => { const at = rest.indexOf(name); return at < 0 ? undefined : rest[at + 1]; };
const flags = (name) => rest.flatMap((arg, at) => (arg === name ? [rest[at + 1]] : []));
const log = (line) => appendFileSync(dir + "/calls.log", line + "\\n");
const fail = (text) => { console.error(text); process.exit(1); };
const tag = rest[0];
if (cmd !== "release") fail("unexpected " + cmd);
const digest = (text) => process.env.NULL_DIGESTS === "1" ? null : "sha256:" + createHash("sha256").update(text).digest("hex");
if (sub === "view") {
  const release = state[tag];
  if (!release) fail("release not found");
  const starter = release.starter ?? [];
  console.log(JSON.stringify({ isDraft: release.isDraft, name: release.name, body: release.body, assets: Object.keys(release.assets).map((name) => starter.includes(name) ? { name, state: "starter", digest: digest(release.assets[name]) } : { name, state: "uploaded", digest: digest(release.assets[name]) }) }));
} else if (sub === "download") {
  for (const name of flags("-p")) {
    if (state[tag].assets[name] === undefined) fail("no asset " + name);
    writeFileSync((flag("-O") ?? flag("-D") + "/" + name), state[tag].assets[name]);
  }
} else if (sub === "upload" || sub === "create") {
  const files = rest.slice(1).filter((arg, at, all) => arg.startsWith("/") && !all[at - 1]?.startsWith("--"));
  const release = sub === "create" ? (state[tag] = { isDraft: true, name: flag("--title"), body: flag("--notes"), assets: {} }) : state[tag];
  if (!release) fail("release not found");
  for (const file of files) {
    const name = file.split("/").pop();
    if (sub === "upload" && process.env.FAIL_UPLOAD === String(state.uploads = (state.uploads ?? 0) + 1)) { save(); fail("upload failed"); }
    if (sub === "upload" && rest.includes("--clobber") && release.assets[name] !== undefined) {
      delete release.assets[name];
      if (process.env.STOP_AFTER_DELETE === "1") { save(); fail("stopped after delete"); }
    }
    release.assets[name] = readFileSync(file, "utf8");
    if (release.starter) release.starter = release.starter.filter((held) => held !== name);
  }
  if (sub === "create") {
    if (process.env.STOP_BEFORE_PUBLISH === "1") { save(); fail("stopped before publish"); }
    release.isDraft = false;
  }
  log(sub + " " + tag + " " + files.map((f) => f.split("/").pop()).join(","));
  save();
} else if (sub === "edit") {
  const release = state[tag];
  release.name = flag("--title") ?? release.name;
  release.body = flag("--notes") ?? release.body;
  if (rest.includes("--draft=false")) release.isDraft = false;
  log("edit " + tag);
  save();
} else fail("unexpected " + sub);
`;

const dirs: string[] = [];

afterEach(() => {
  for (const dir of dirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

export const published = (version: string, text = version): FakeRelease => ({
  isDraft: false,
  name: version,
  body: "",
  assets: {
    "install.sh": `sh ${text}`,
    "install.ps1": `ps ${text}`,
    [`pico-${version}-darwin-arm64.tar.gz`]: "a",
    [`pico-${version}-darwin-arm64.tar.gz.sha256`]: "a",
    [`pico-${version}-darwin-arm64.blob`]: "ab",
    [`pico-${version}-darwin-arm64.index.json.gz`]: "ai",
    [`pico-${version}-windows-x64.tar.gz`]: "w",
    [`pico-${version}-windows-x64.tar.gz.sha256`]: "w",
    [`pico-${version}-windows-x64.blob`]: "wb",
    [`pico-${version}-windows-x64.index.json.gz`]: "wi",
  },
});

export const setup = (script: string, releases: Record<string, FakeRelease>) => {
  const dir = mkdtempSync(join(tmpdir(), "fake-gh-"));
  dirs.push(dir);
  mkdirSync(join(dir, "bin"));
  writeFileSync(join(dir, "bin", "gh"), fakeGh);
  chmodSync(join(dir, "bin", "gh"), 0o755);
  writeFileSync(join(dir, "state.json"), JSON.stringify(releases));
  writeFileSync(join(dir, "calls.log"), "");
  const state = (): Record<string, FakeRelease> =>
    JSON.parse(readFileSync(join(dir, "state.json"), "utf8"));
  const calls = () =>
    readFileSync(join(dir, "calls.log"), "utf8").trim().split("\n").filter(Boolean);
  const run = (tags: string[], env: Record<string, string> = {}) => {
    const run = Bun.spawnSync(["bun", join(import.meta.dirname, "..", "release", script)], {
      stdin: Buffer.from(tags.join("\n")),
      env: {
        ...process.env,
        PATH: `${join(dir, "bin")}:${process.env.PATH}`,
        FAKE_DIR: dir,
        GH_REPO: "usepico/pico",
        ...env,
      },
    });
    return { code: run.exitCode, out: run.stdout.toString(), err: run.stderr.toString() };
  };
  return { state, calls, run };
};
