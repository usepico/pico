import { chmodSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from "node:fs";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { afterEach, describe, expect, it } from "vitest";

interface FakeRelease {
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

const published = (version: string, text = version): FakeRelease => ({
  isDraft: false,
  name: version,
  body: "",
  assets: {
    "install.sh": `sh ${text}`,
    "install.ps1": `ps ${text}`,
    [`pico-${version}-darwin-arm64.tar.gz`]: "a",
    [`pico-${version}-darwin-arm64.tar.gz.sha256`]: "a",
    [`pico-${version}-windows-x64.tar.gz`]: "w",
    [`pico-${version}-windows-x64.tar.gz.sha256`]: "w",
  },
});

const setup = (releases: Record<string, FakeRelease>) => {
  const dir = mkdtempSync(join(tmpdir(), "nightly-"));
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
  const nightly = (tags: string[], env: Record<string, string> = {}) => {
    const run = Bun.spawnSync(["bun", join(import.meta.dirname, "nightly.ts")], {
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
  return { state, calls, nightly };
};

const notesFor = (version: string) =>
  [
    `Installs [${version}](https://github.com/usepico/pico/releases/tag/${version}).`,
    "Install or upgrade on macOS (Apple silicon): `curl -fsSL https://github.com/usepico/pico/releases/download/nightly/install.sh | sh`",
    "Install or upgrade on Windows (x64, with Developer Mode on), in PowerShell: `irm https://github.com/usepico/pico/releases/download/nightly/install.ps1 | iex`",
  ].join("\n\n");

describe("nightly.ts", () => {
  it("creates nightly from the newest version's own installers, with the commands and that version in its notes", () => {
    const { state, nightly } = setup({
      "2026.1230.9": published("2026.1230.9"),
      "2026.1230.10": published("2026.1230.10"),
    });
    const run = nightly(["2026.1230.9", "2026.1230.10", "nightly"]);
    expect(run.code).toBe(0);
    expect(state().nightly).toEqual({
      isDraft: false,
      name: "Nightly",
      body: notesFor("2026.1230.10"),
      assets: { "install.sh": "sh 2026.1230.10", "install.ps1": "ps 2026.1230.10" },
    });
  });

  it("moves an existing nightly to a newer version, and a second run changes nothing", () => {
    const { state, calls, nightly } = setup({
      "2026.1230.0": published("2026.1230.0"),
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.0"),
        assets: { "install.sh": "sh 2026.1230.0", "install.ps1": "ps 2026.1230.0" },
      },
    });
    const tags = ["2026.1230.0", "2026.1230.1", "nightly"];
    expect(nightly(tags).code).toBe(0);
    expect(state().nightly?.assets).toEqual({
      "install.sh": "sh 2026.1230.1",
      "install.ps1": "ps 2026.1230.1",
    });
    expect(state().nightly?.body).toBe(notesFor("2026.1230.1"));
    const before = JSON.stringify(state());
    const writes = calls().length;
    expect(nightly(tags).code).toBe(0);
    expect(JSON.stringify(state())).toBe(before);
    expect(calls().length).toBe(writes);
  });

  it("replaces only the installer that differs", () => {
    const { calls, nightly } = setup({
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.1"),
        assets: { "install.sh": "sh 2026.1230.1", "install.ps1": "old" },
      },
    });
    expect(nightly(["2026.1230.1"]).code).toBe(0);
    expect(calls()).toEqual(["upload nightly install.ps1"]);
  });

  it("keeps the old notes when the job dies between the two installers, and the next run finishes", () => {
    const { state, nightly } = setup({
      "2026.1230.0": published("2026.1230.0"),
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.0"),
        assets: { "install.sh": "sh 2026.1230.0", "install.ps1": "ps 2026.1230.0" },
      },
    });
    const tags = ["2026.1230.0", "2026.1230.1"];
    expect(nightly(tags, { FAIL_UPLOAD: "2" }).code).toBe(1);
    expect(state().nightly?.assets["install.sh"]).toBe("sh 2026.1230.1");
    expect(state().nightly?.assets["install.ps1"]).toBe("ps 2026.1230.0");
    expect(state().nightly?.body).toBe(notesFor("2026.1230.0"));
    expect(nightly(tags).code).toBe(0);
    expect(state().nightly?.assets["install.ps1"]).toBe("ps 2026.1230.1");
    expect(state().nightly?.body).toBe(notesFor("2026.1230.1"));
  });

  it("brings nightly up to date when the newest version was published by an earlier run", () => {
    const { state, nightly } = setup({ "2026.1230.0": published("2026.1230.0") });
    expect(nightly(["2026.1230.0"]).code).toBe(0);
    expect(state().nightly?.body).toBe(notesFor("2026.1230.0"));
  });

  it("leaves nightly alone when the newest version is a draft, lacks an asset, or has no release", () => {
    const draft = { ...published("2026.1230.1"), isDraft: true };
    const partial = published("2026.1230.1");
    delete partial.assets["install.ps1"];
    for (const releases of [
      { "2026.1230.1": draft },
      { "2026.1230.1": partial },
      {} as Record<string, FakeRelease>,
    ]) {
      const { state, calls, nightly } = setup({
        "2026.1230.0": published("2026.1230.0"),
        ...releases,
      });
      const run = nightly(["2026.1230.0", "2026.1230.1"]);
      expect(run.code).toBe(1);
      expect(run.err).toContain("2026.1230.1 is not fully published");
      expect(state().nightly).toBeUndefined();
      expect(calls()).toEqual([]);
    }
  });

  it("completes and publishes a nightly draft that an earlier run left", () => {
    const { state, nightly } = setup({ "2026.1230.1": published("2026.1230.1") });
    const tags = ["2026.1230.1"];
    expect(nightly(tags, { STOP_BEFORE_PUBLISH: "1" }).code).toBe(1);
    expect(state().nightly?.isDraft).toBe(true);
    expect(nightly(tags).code).toBe(0);
    expect(state().nightly).toEqual({
      isDraft: false,
      name: "Nightly",
      body: notesFor("2026.1230.1"),
      assets: { "install.sh": "sh 2026.1230.1", "install.ps1": "ps 2026.1230.1" },
    });
  });

  it("leaves nightly alone when a version asset is not uploaded yet", () => {
    const unfinished = {
      ...published("2026.1230.1"),
      starter: ["pico-2026.1230.1-windows-x64.tar.gz"],
    };
    const { state, calls, nightly } = setup({ "2026.1230.1": unfinished });
    const run = nightly(["2026.1230.1"]);
    expect(run.code).toBe(1);
    expect(run.err).toContain("is not fully published");
    expect(state().nightly).toBeUndefined();
    expect(calls()).toEqual([]);
  });

  it("replaces an installer in nightly that never finished uploading", () => {
    const { state, nightly } = setup({
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.1"),
        assets: { "install.sh": "sh 2026.1230.1", "install.ps1": "ps 2026.1230.1" },
        starter: ["install.ps1"],
      },
    });
    expect(nightly(["2026.1230.1"]).code).toBe(0);
    expect(state().nightly?.starter).toEqual([]);
    expect(state().nightly?.assets["install.ps1"]).toBe("ps 2026.1230.1");
  });

  it("puts back an installer that a run removed before it could upload the new one", () => {
    const { state, nightly } = setup({
      "2026.1230.0": published("2026.1230.0"),
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.0"),
        assets: { "install.sh": "sh 2026.1230.0", "install.ps1": "ps 2026.1230.0" },
      },
    });
    const tags = ["2026.1230.0", "2026.1230.1"];
    expect(nightly(tags, { STOP_AFTER_DELETE: "1" }).code).toBe(1);
    expect(Object.keys(state().nightly?.assets ?? {})).toEqual(["install.ps1"]);
    expect(nightly(tags).code).toBe(0);
    expect(state().nightly?.assets).toEqual({
      "install.sh": "sh 2026.1230.1",
      "install.ps1": "ps 2026.1230.1",
    });
  });

  it("replaces an installer whose digest GitHub reports as null", () => {
    const { state, nightly } = setup({
      "2026.1230.1": published("2026.1230.1"),
      nightly: {
        isDraft: false,
        name: "Nightly",
        body: notesFor("2026.1230.1"),
        assets: { "install.sh": "sh 2026.1230.1", "install.ps1": "old" },
      },
    });
    expect(nightly(["2026.1230.1"], { NULL_DIGESTS: "1" }).code).toBe(0);
    expect(state().nightly?.assets["install.ps1"]).toBe("ps 2026.1230.1");
  });
});
