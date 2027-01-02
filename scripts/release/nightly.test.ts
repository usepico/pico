import { describe, expect, it } from "vitest";
import { type FakeRelease, published, setup as setupFakeGh } from "../test/release-fake-gh.ts";

const setup = (releases: Record<string, FakeRelease>) => {
  const { state, calls, run } = setupFakeGh("nightly.ts", releases);
  return { state, calls, nightly: run };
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
    const noBlob = published("2026.1230.1");
    delete noBlob.assets["pico-2026.1230.1-windows-x64.blob"];
    const noIndex = published("2026.1230.1");
    delete noIndex.assets["pico-2026.1230.1-darwin-arm64.index.json.gz"];
    for (const releases of [
      { "2026.1230.1": draft },
      { "2026.1230.1": partial },
      { "2026.1230.1": noBlob },
      { "2026.1230.1": noIndex },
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
